"""Standalone Motion Sequence 2.0 builder for web assets, macOS app bundle, and Motion Key AU."""
import pathlib
import plistlib
import shutil
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
OUT = pathlib.Path(sys.argv[1]).resolve() if len(sys.argv) > 1 and not sys.argv[1].startswith('-') else (HERE / '.build' / 'dist')
OUT.mkdir(parents=True, exist_ok=True)


def run(*cmd):
    subprocess.run(cmd, check=True, cwd=HERE)


def bundle(name, identifier, info, source, frameworks, plugin=False, short_version='2.0.0'):
    path = OUT / (name + ('.component' if plugin else '.app'))
    base = path / 'Contents'
    (base / 'MacOS').mkdir(parents=True, exist_ok=True)
    meta = dict(
        CFBundleDevelopmentRegion='en',
        CFBundleExecutable=name,
        CFBundleIdentifier='org.motionsequence.' + identifier,
        CFBundleInfoDictionaryVersion='6.0',
        CFBundleName=name,
        CFBundlePackageType='BNDL' if plugin else 'APPL',
        CFBundleShortVersionString='1.0.0' if plugin else short_version,
        CFBundleVersion='1' if plugin else '200',
        LSMinimumSystemVersion='13.0',
        **info,
    )
    (base / 'Info.plist').write_bytes(plistlib.dumps(meta))
    flags = [
        '-std=c++17', '-fobjc-arc', '-O2', '-Wall', '-Wextra',
        '-Wno-unused-parameter', '-Wno-deprecated-declarations',
        '-mmacosx-version-min=13.0', '-fvisibility=hidden',
    ]
    if plugin:
        flags += ['-bundle']
    for fw in frameworks.split():
        flags += ['-framework', fw]
    run('clang++', *flags, source, '-o', base / 'MacOS' / name)
    run('codesign', '--force', '--sign', '-', path)
    run('codesign', '--verify', '--strict', path)
    return path


def build_web(name='Motion Sequence'):
    src_engine = HERE / 'engine'
    src_web = HERE / 'web'
    for file in sorted(src_engine.rglob('*.js')):
        run('node', '--check', file)

    res_dir = OUT / (name + '.app') / 'Contents' / 'Resources'
    out_web = res_dir / 'web'
    if out_web.exists():
        shutil.rmtree(out_web)
    shutil.copytree(src_web, out_web)
    shutil.copytree(src_engine, out_web / 'engine', dirs_exist_ok=True)

    for file in sorted(out_web.rglob('*.js')):
        run('node', '--check', file)
    return out_web


if __name__ == '__main__':
    args = sys.argv[1:]
    web_only = '--web' in args
    app_only = '--app' in args
    resources = build_web('Motion Sequence')

    if not web_only:
        bundle(
            'Motion Sequence',
            'MotionSequence',
            dict(
                NSCameraUsageDescription='Uses local Vision hand, face, and body tracking without storing or transmitting video.',
                NSHighResolutionCapable=True,
                NSPrincipalClass='NSApplication',
            ),
            'mac/App.mm',
            'Cocoa WebKit AVFoundation CoreMedia CoreVideo CoreGraphics CoreImage Vision CoreMIDI',
            short_version='2.0.0',
        )
        if not app_only:
            component = dict(
                description='MIDI CC 20 to sidechain key',
                factoryFunction='MotionKeyFactory',
                manufacturer='MoSq',
                name='Motion Sequence: Motion Key',
                sandboxSafe=True,
                subtype='MsKy',
                tags=['Instrument'],
                type='aumu',
                version=65536,
            )
            au_path = bundle(
                'Motion Key',
                'MotionKey',
                dict(AudioComponents=[component]),
                'mac/Key.mm',
                'Foundation AudioToolbox',
                plugin=True,
            )
            host_bin = OUT / 'host'
            run(
                'clang++', '-std=c++17', '-O2', '-fobjc-arc', '-Wno-deprecated-declarations',
                'tests/host.mm', '-framework', 'AudioToolbox', '-framework', 'Foundation',
                '-o', host_bin,
            )
            run(host_bin, au_path / 'Contents' / 'MacOS' / 'Motion Key', OUT / 'key.f32')

    print('Built Motion Sequence 2.0 resources in', resources)
