# "pio run -t publish" copies the firmware to /firmware in the repository, together with the version
# info that the web page "Check firmware update" reads. Commit and push both files to publish them.
Import("env")
import hashlib, json, os, re, shutil, subprocess


def publish(source, target, env):
    project_dir = env.subst("$PROJECT_DIR")
    out_dir = os.path.join(project_dir, "..", "firmware")
    binary = env.subst("$BUILD_DIR/${PROGNAME}.bin")

    with open(os.path.join(project_dir, "lib", "BWC_unified", "FW_VERSION.h")) as f:
        version = re.search(r'FW_VERSION "(.+?)"', f.read()).group(1)
    with open(binary, "rb") as f:
        data = f.read()
    if version.encode() not in data:
        print(f"ERROR: {binary} was not built from version {version}")
        return 1

    os.makedirs(out_dir, exist_ok=True)
    shutil.copy(binary, os.path.join(out_dir, "firmware.bin"))
    info = {"version": version, "size": len(data), "md5": hashlib.md5(data).hexdigest()}
    with open(os.path.join(out_dir, "version.json"), "w", newline="\n") as f:
        json.dump(info, f, indent=2)
        f.write("\n")
    print("Published to", os.path.normpath(out_dir), info)

    # Local settings end up in the binary that everyone downloads
    local = subprocess.run(["git", "diff", "HEAD", "--name-only", "--", "src/config.h", "platformio.ini", "platformio_override.ini"],
                           cwd=project_dir, capture_output=True, text=True).stdout.split()
    if local:
        print("WARNING: built with uncommitted local settings, check them before you push:", ", ".join(local))


env.AddCustomTarget("publish", "$BUILD_DIR/${PROGNAME}.bin", publish, title="Publish firmware",
                    description="Copy the firmware to /firmware for the web update")
