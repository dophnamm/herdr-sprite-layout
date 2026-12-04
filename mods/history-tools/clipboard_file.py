import base64
import ctypes as c
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


# Keep output well within the core's capture limit, including base64 overhead.
READ_CHUNK = """
import base64, json, os, stat, sys
with open(sys.argv[1], 'rb') as source:
    def revision():
        info = os.fstat(source.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise ValueError('The transcript is not a regular file.')
        return [info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns]
    before = revision()
    if sys.argv[3] and before != json.loads(sys.argv[3]):
        raise ValueError('The transcript changed during the copy. Try again.')
    source.seek(int(sys.argv[2]))
    chunk = source.read(512 * 1024)
    if before != revision():
        raise ValueError('The transcript changed during the copy. Try again.')
    print(json.dumps({'revision': before, 'data': base64.b64encode(chunk).decode()}))
"""


def stage_remote(machine, source):
    hc = shutil.which("hc") or str(Path.home() / ".local/bin/hc")
    staging = Path(tempfile.mkdtemp(prefix="pixel-sessions-transcript-"))
    name = source.replace("\\", "/").rsplit("/", 1)[-1]
    destination = staging / name
    revision = ""
    offset = 0
    try:
        with destination.open("xb") as output:
            while True:
                result = subprocess.run(
                    [hc, "exec", "--on", machine, "--timeout", "15", "python3", "-c",
                     READ_CHUNK, source, str(offset), revision],
                    capture_output=True, text=True, timeout=18,
                )
                if result.returncode:
                    raise ValueError(result.stderr.strip() or "Cannot read the remote transcript.")
                reply = json.loads(result.stdout)
                revision = json.dumps(reply["revision"])
                size = reply["revision"][2]
                chunk = base64.b64decode(reply["data"], validate=True)
                if offset + len(chunk) > size or not chunk and offset < size:
                    raise ValueError("The remote transcript copy is incomplete.")
                output.write(chunk)
                offset += len(chunk)
                if offset == size:
                    break
        return destination
    except Exception:
        shutil.rmtree(staging)
        raise


class Pasteboard:
    def __init__(self, name=None):
        c.CDLL("/System/Library/Frameworks/AppKit.framework/AppKit")
        self.objc = c.CDLL("/usr/lib/libobjc.A.dylib")
        for function in (self.objc.objc_getClass, self.objc.sel_registerName):
            function.restype = c.c_void_p
            function.argtypes = [c.c_char_p]
        cls = self.objc.objc_getClass(b"NSPasteboard")
        self.board = (self.send(cls, b"pasteboardWithName:", c.c_void_p, (c.c_void_p, self.string(name)))
                      if name else self.send(cls, b"generalPasteboard"))

    def send(self, receiver, selector, result=c.c_void_p, *args):
        method = c.CFUNCTYPE(result, c.c_void_p, c.c_void_p, *(kind for kind, _ in args))
        return method(("objc_msgSend", self.objc))(
            receiver, self.objc.sel_registerName(selector), *(value for _, value in args)
        )

    def string(self, value):
        return self.send(self.objc.objc_getClass(b"NSString"), b"stringWithUTF8String:",
                         c.c_void_p, (c.c_char_p, os.fsencode(value)))

    def change_count(self):
        return self.send(self.board, b"changeCount", c.c_long)

    def write_file(self, path):
        url = self.send(self.objc.objc_getClass(b"NSURL"), b"fileURLWithPath:",
                        c.c_void_p, (c.c_void_p, self.string(path)))
        items = self.send(self.objc.objc_getClass(b"NSArray"), b"arrayWithObject:",
                          c.c_void_p, (c.c_void_p, url))
        self.send(self.board, b"clearContents", c.c_long)
        if not self.send(self.board, b"writeObjects:", c.c_bool, (c.c_void_p, items)):
            raise ValueError("macOS could not copy the file to the clipboard.")


def copy_file(machine, source):
    if sys.platform != "darwin" or not source.lower().endswith(".jsonl"):
        raise ValueError("Copying a JSONL file requires a Mac.")
    board = Pasteboard()
    change_count = board.change_count()
    path = stage_remote(machine, source) if machine else Path(source)
    try:
        if not path.is_file():
            raise ValueError("The transcript file is unavailable. Refresh History and try again.")
        if board.change_count() != change_count:
            raise ValueError("The clipboard changed during the copy. Try again.")
        board.write_file(path)
    except Exception:
        if machine:
            shutil.rmtree(path.parent)
        raise


if __name__ == "__main__":
    try:
        copy_file(*sys.argv[1:])
    except (ValueError, OSError, subprocess.TimeoutExpired) as error:
        sys.exit(str(error))
