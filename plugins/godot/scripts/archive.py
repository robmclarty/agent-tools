"""Copy one unambiguous data pack to a caller-owned disposable file."""
from hashlib import sha256
import json
from pathlib import Path
import stat
import sys
from zipfile import BadZipFile, ZipFile


def read_pack(source, target):
    with source.open("rb") as stream:
        before = source.stat()
        if not stat.S_ISREG(before.st_mode):
            raise ValueError("not-regular")
        stamp = sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            stamp.update(chunk)
        with ZipFile(stream) as z:
            options = []
            for entry in z.infolist():
                name = entry.filename
                if not name.lower().endswith(".pck"):
                    continue
                # Finder includes a second AppleDouble file ending in .pck.
                if name.startswith("__MACOSX/") and name.split("/")[-1].startswith("._"):
                    continue
                if (entry.orig_filename != name or ":" in name or "\\" in name or
                        any(p in ("", ".", "..") for p in name.split("/")) or
                        stat.S_IFMT(entry.external_attr >> 16) not in (0, stat.S_IFREG)):
                    raise ValueError("unsafe-member")
                options.append(entry)
            if len(options) != 1:
                raise ValueError("ambiguous-pack" if options else "missing-pack")
            member = options[0]
            if not 4 <= member.file_size <= 2 ** 31 or member.flag_bits & 1:
                raise ValueError("unsupported-pack")
            copied = 0
            data = sha256()
            with z.open(member) as content, target.open("xb") as out:
                for chunk in iter(lambda: content.read(1024 * 1024), b""):
                    if copied == 0 and not chunk.startswith(b"GDPC"):
                        raise ValueError("invalid-pack")
                    copied += len(chunk)
                    data.update(chunk)
                    out.write(chunk)
        after = source.stat()
        if copied != member.file_size or before.st_ino != after.st_ino or before.st_mtime_ns != after.st_mtime_ns:
            raise ValueError("changed-input")
        return {"archiveHash": stamp.hexdigest(), "packHash": data.hexdigest()}


if __name__ == "__main__":
    try:
        print(json.dumps(read_pack(Path(sys.argv[1]), Path(sys.argv[2]))))
    except (BadZipFile, OSError, ValueError, RuntimeError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
