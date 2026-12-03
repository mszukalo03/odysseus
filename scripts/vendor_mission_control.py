#!/usr/bin/env python3
"""Copy Mission Control's UI module from omega-code into this repo (extensions/mission_control/static/mc.js).

    python3 scripts/vendor_mission_control.py ~/code/omega-code/agent-loop/agentloop/ui/mc.js

The extension serves this copy to the admin page instead of fetching a script from agent-loopd at run time. Review
the diff (it is a JavaScript file that runs with an admin session) and commit it with the omega-code commit it
came from in the message. Re-run it whenever agent-loop's UI changes."""
import hashlib
import shutil
import sys
from pathlib import Path

DEST = Path(__file__).resolve().parent.parent / "extensions" / "mission_control" / "static" / "mc.js"


def main(argv):
    if len(argv) != 2:
        print(__doc__)
        return 2
    src = Path(argv[1]).expanduser()
    if not src.is_file():
        print(f"no such file: {src}", file=sys.stderr)
        return 1
    shutil.copyfile(src, DEST)
    print(f"{DEST.relative_to(DEST.parents[3])}  sha256 {hashlib.sha256(DEST.read_bytes()).hexdigest()}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
