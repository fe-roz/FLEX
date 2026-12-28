"""When FLEX Field lets the phone's screen go off (android/.../ScreenSleep.kt), run on a made-up clock with the
Kotlin compiler that comes with Gradle. FLEX_KOTLIN_LIB points to another folder with the compiler's jars."""
import glob, os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(os.path.dirname(HERE))
libs = [os.environ['FLEX_KOTLIN_LIB']] if os.environ.get('FLEX_KOTLIN_LIB') else sorted(glob.glob(os.path.expanduser('~/.gradle/wrapper/dists/gradle-*/*/gradle-*/lib')))
java = os.path.join(os.environ.get('JAVA_HOME') or os.path.expanduser('~/opt/jdk17'), 'bin', 'java')
if not (libs and os.path.exists(java) and glob.glob(libs[-1] + '/kotlin-compiler-embeddable-*.jar')):
    print('SKIPPED: no Kotlin compiler or JDK here'); sys.exit(0)
std = glob.glob(libs[-1] + '/kotlin-stdlib-[0-9]*.jar')[0]
with tempfile.TemporaryDirectory() as ko:
    r = subprocess.run([java, '-cp', libs[-1] + '/*', 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler', '-no-stdlib', '-nowarn', '-cp', std, '-d', ko,
                        os.path.join(ROOT, 'android/app/src/main/java/com/feroz/flexviewer/ScreenSleep.kt'), os.path.join(HERE, 'ScreenSleepMain.kt')], capture_output=True, text=True)
    if r.returncode: print(r.stdout[-2000:] + r.stderr[-2000:]); sys.exit(1)
    sys.exit(subprocess.run([java, '-cp', ko + os.pathsep + std, 'ScreenSleepMainKt']).returncode)
