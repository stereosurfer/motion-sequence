"""Standalone Motion Sequence 2.0 builder for web assets, macOS app bundle, AU & CLAP plugins."""
import pathlib
import plistlib
import shutil
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent


def run(*cmd):
    subprocess.run(cmd, check=True, cwd=HERE)


def bundle(out_dir, name, identifier, info, source, frameworks, ext=None, extra_flags=(), short_version='2.0.0'):
    plugin = ext is not None
    suffix = ext if plugin else '.app'
    path = out_dir / (name + suffix)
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
    flags += list(extra_flags)
    for fw in frameworks.split():
        flags += ['-framework', fw]
    run('clang++', *flags, source, '-o', base / 'MacOS' / name)
    run('codesign', '--force', '--sign', '-', path)
    run('codesign', '--verify', '--strict', path)
    return path


def build_web(out_dir, name='Motion Sequence'):
    src_engine = HERE / 'engine'
    src_web = HERE / 'web'
    for file in sorted(src_engine.rglob('*.js')):
        run('node', '--check', file)

    res_dir = out_dir / (name + '.app') / 'Contents' / 'Resources'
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
    out_dir = pathlib.Path(args[0]).resolve() if args and not args[0].startswith('-') else (HERE / '.build' / 'dist')
    out_dir.mkdir(parents=True, exist_ok=True)

    web_only = '--web' in args
    app_only = '--app' in args
    plugins_only = '--plugins-only' in args
    no_host = '--no-host' in args

    resources = None
    if not plugins_only:
        resources = build_web(out_dir, 'Motion Sequence')

    if not web_only:
        if not plugins_only:
            bundle(
                out_dir,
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
            key_comp = dict(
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
            au_key = bundle(
                out_dir,
                'Motion Key',
                'MotionKey',
                dict(AudioComponents=[key_comp]),
                'mac/Key.mm',
                'Foundation AudioToolbox',
                ext='.component',
            )
            midifx_comp = dict(
                description='Receives live CoreMIDI from Motion Sequence app for MIDI FX routing',
                factoryFunction='MotionMidiFXFactory',
                manufacturer='MoSq',
                name='Motion Sequence: Motion MIDI FX',
                sandboxSafe=True,
                subtype='MsMf',
                tags=['MIDI Effect'],
                type='aumi',
                version=65536,
            )
            bundle(
                out_dir,
                'Motion MIDI FX',
                'MotionMidiFX',
                dict(AudioComponents=[midifx_comp]),
                'mac/MidiFX.mm',
                'Foundation AudioToolbox CoreMIDI',
                ext='.component',
            )
            bundle(
                out_dir,
                'Motion MIDI FX',
                'MotionMidiFX.clap',
                dict(NSHumanReadableCopyright='MIT License — Motion Sequence'),
                'mac/MidiFXClap.mm',
                'Foundation CoreMIDI',
                ext='.clap',
                extra_flags=('-I', 'mac/vendor/clap/include'),
                short_version='2.0.0',
            )
            if not no_host:
                host_bin = out_dir / 'host'
                run(
                    'clang++', '-std=c++17', '-O2', '-fobjc-arc', '-Wno-deprecated-declarations',
                    'tests/host.mm', '-framework', 'AudioToolbox', '-framework', 'Foundation',
                    '-o', host_bin,
                )
                run(host_bin, au_key / 'Contents' / 'MacOS' / 'Motion Key', out_dir / 'key.f32')

    if resources:
        print('Built Motion Sequence 2.0 resources in', resources)
    else:
        print('Built Motion Sequence 2.0 plugins in', out_dir)
