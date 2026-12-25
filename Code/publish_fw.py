# "pio run -t publish" copies the firmware and the file system image to /firmware in the repository, together with
# the version info that the web page "Check firmware update" reads. Commit and push the files to publish them.
Import("env")
import hashlib, json, os, re, shutil, subprocess, sys


def publish(source, target, env):
    project_dir = env.subst("$PROJECT_DIR")
    out_dir = os.path.join(project_dir, "..", "firmware")
    build_dir = env.subst("$BUILD_DIR")
    binary = env.subst("$BUILD_DIR/${PROGNAME}.bin")
    fs_image = os.path.join(build_dir, "littlefs.bin")
    data_dir = os.path.join(project_dir, "data")

    # Set by version.py from git (FW_VERSION.h only includes the generated header)
    version = env.get("FW_VERSION", "unknown")
    release = env.get("FW_RELEASE", "unknown")
    with open(binary, "rb") as f:
        if version.encode() not in f.read():
            print(f"ERROR: {binary} was not built from version {version}")
            return 1

    # Everything in data/ ends up in the image. Don't publish private files, such as a backup of someone's settings.
    known = {"webversion.txt"}
    for source_dir in ("webInterface/pages", "webInterface/static", "data_base"):
        known.update(os.listdir(os.path.join(project_dir, source_dir)))
    unknown = sorted(set(os.listdir(data_dir)) - known) if os.path.isdir(data_dir) else []
    if unknown:
        print("ERROR: move these files out of data/, they are not part of the project:", ", ".join(unknown))
        return 1

    if subprocess.run([sys.executable, "-m", "platformio", "run", "-t", "buildfs", "-e", env["PIOENV"]], cwd=project_dir).returncode:
        print("ERROR: couldn't build the file system image")
        return 1

    def info(path):
        with open(path, "rb") as f:
            data = f.read()
        return {"size": len(data), "md5": hashlib.md5(data).hexdigest()}

    # These are compressed by gzip_littlefs.py
    files = sorted(name + ".gz" if name.endswith((".js", ".css", ".html", ".ico")) else name for name in os.listdir(data_dir))
    version_info = {"version": version, "release": release, **info(binary), "filesystem": {**info(fs_image), "files": files}}

    os.makedirs(out_dir, exist_ok=True)
    shutil.copy(binary, os.path.join(out_dir, "firmware.bin"))
    shutil.copy(fs_image, os.path.join(out_dir, "littlefs.bin"))
    with open(os.path.join(out_dir, "version.json"), "w", newline="\n") as f:
        json.dump(version_info, f, indent=2)
        f.write("\n")
    print("Published", version, "(" + release + ")", "to", os.path.normpath(out_dir))

    # Local settings end up in the binary that everyone downloads
    local = subprocess.run(["git", "diff", "HEAD", "--name-only", "--", "src/config.h", "platformio.ini", "platformio_override.ini"],
                           cwd=project_dir, capture_output=True, text=True).stdout.split()
    if local:
        print("WARNING: built with uncommitted local settings, check them before you push:", ", ".join(local))


env.AddCustomTarget("publish", "$BUILD_DIR/${PROGNAME}.bin", publish, title="Publish firmware",
                    description="Copy the firmware and file system to /firmware for the web update")
