"""A free program from Ubuntu's own package servers, for this user only: apt downloads and checks the packages, and they are only
unpacked into a folder of ours. No root, nothing in the system changes."""
import os
import re
import shutil
import subprocess


class Failed(Exception):
    pass


def get(home, wanted):
    """What apt would install for `wanted` › home/root."""
    plan = subprocess.run(["apt-get", "-s", "--no-install-recommends", "install", *wanted], capture_output=True, text=True, env=dict(os.environ, LC_ALL="C"), stdin=subprocess.DEVNULL)
    names = [m for m in re.findall(r"^Inst (\S+)", plan.stdout, re.M) if re.fullmatch(r"[a-z0-9][a-z0-9.+-]*(:[a-z0-9]+)?", m)]
    if plan.returncode or not any(n.split(":")[0] == wanted[0] for n in names):
        raise Failed("This PC’s list of software doesn’t have it. Update the system once (Settings › Updates) and try again.")
    debs, root = os.path.join(home, "debs"), os.path.join(home, "root")
    for folder in (debs, root + ".new"):
        shutil.rmtree(folder, ignore_errors=True)
        os.makedirs(folder)
    if subprocess.run(["apt-get", "download", *names], cwd=debs, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
        raise Failed("The download did not work. Is the internet on? Try again in a moment.")
    for deb in sorted(os.listdir(debs)):
        if subprocess.run(["dpkg", "-x", os.path.join(debs, deb), root + ".new"], stdin=subprocess.DEVNULL).returncode:
            raise Failed("Unpacking did not work.")
    shutil.rmtree(debs)
    shutil.rmtree(root, ignore_errors=True)
    os.replace(root + ".new", root)


def libraries(home):
    """The folder with its libraries, like …/usr/lib/x86_64-linux-gnu."""
    folder = os.path.join(home, "root", "usr", "lib")
    return next((d.path for d in os.scandir(folder) if d.name.endswith("-linux-gnu")), folder)
