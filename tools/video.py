"""Render the final frame of a trusted offline clip against its matching state."""
import argparse
import os
import subprocess
import tempfile
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('format', choices=['rtp-h264', 'h264', 'hevc'])
    parser.add_argument('clip', type=Path)
    parser.add_argument('state', type=Path)
    args = parser.parse_args()
    codec, clip = args.format, args.clip
    with tempfile.TemporaryDirectory() as directory:
        frame = Path(directory) / 'last.png'
        if codec == 'rtp-h264':
            codec = 'h264'
            clip = Path(directory) / 'track.h264'
            with args.clip.open('rb') as src, clip.open('wb') as dst:
                result = subprocess.run(['build/replay'], stdin=src, stdout=dst)
            if result.returncode:
                return result.returncode
        subprocess.run([os.environ.get('FFMPEG', 'ffmpeg'), '-v', 'error', '-xerror',
                        '-f', codec, '-i', str(clip.resolve()), '-vsync', '0',
                        '-update', '1', '-threads', '1', str(frame)], check=True)
        return subprocess.run(['node', 'tools/render.js', str(frame), args.state]).returncode


if __name__ == '__main__':
    raise SystemExit(main())
