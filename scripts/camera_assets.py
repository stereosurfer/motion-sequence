"""Install pinned browser-only inference assets into a built web directory, never the user's home."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from urllib.request import urlopen
import argparse
import tarfile

VERSION = "0.10.21"
PACKAGE = f"https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-{VERSION}.tgz"
PACKAGE_HASH = "343736570f433c0100ffc360dbe70f09cc502a5fc573f5cd95954692edc9cfde"
MODELS = {
    "hand_landmarker": "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
    "face_landmarker": "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
    "pose_landmarker_lite": "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
}


def prepare(web, cache=None):
    def read(url, name, digest):
        if cache:
            data = (cache / name).read_bytes()
        else:
            with urlopen(url, timeout=90) as response:
                data = response.read()
        if sha256(data).hexdigest() != digest:
            raise ValueError(f"Unexpected SHA-256 for {name}")
        return data

    dest = web / "camera-models"
    if not (web / "camera.js").is_file():
        raise ValueError("Expected the built Motion Sequence web folder")
    files = {}
    with tarfile.open(fileobj=BytesIO(read(PACKAGE, "vision.tgz", PACKAGE_HASH)), mode="r:gz") as archive:
        files["vision.js"] = archive.extractfile("package/vision_bundle.mjs").read()
        for variant in ("", "_nosimd"):
            for ext in ("js", "wasm"):
                name = f"vision_wasm{variant}_internal.{ext}"
                files[name] = archive.extractfile("package/wasm/" + name).read()
    for model, digest in MODELS.items():
        name = model + ".task"
        url = f"https://storage.googleapis.com/mediapipe-models/{model.removesuffix('_lite')}/{model}/float16/1/{name}"
        files[name] = read(url, name, digest)
    files["LICENSE.txt"] = read(f"https://raw.githubusercontent.com/google-ai-edge/mediapipe/v{VERSION}/LICENSE",
                                "LICENSE.txt", "8707eef0533987efc5b155d64761eeb6e20793f50b9bd1a68dad1cf4719d0ed8")
    dest.mkdir(exist_ok=True)
    for name, data in files.items():
        (dest / name).write_bytes(data)
    print("Verified MediaPipe", VERSION, "and 3 models in", dest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("web", type=Path)
    parser.add_argument("--cache", type=Path, help="Directory containing vision.tgz, LICENSE.txt and the three .task files")
    args = parser.parse_args()
    prepare(args.web, args.cache)
