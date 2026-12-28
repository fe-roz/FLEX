"""Where the FLEX Field tests keep their files: $FF_WORK, or a folder in the
system temp directory. run_all.py fills it (synthetic export, a note page)."""
import os, tempfile
WORK = os.environ.get('FF_WORK') or os.path.join(tempfile.gettempdir(), 'flexfield-tests')
os.makedirs(os.path.join(WORK, 'shots'), exist_ok=True)

# For page.evaluate, once the map is up: no dialog over the map, also not one that comes a moment later ("Which project
# is this map part of?" does, sometimes just before and sometimes just after a test has cleared the screen).
NO_DIALOGS = """(() => {
  const clear = () => document.querySelectorAll('.ff-modal').forEach(m => m.remove());
  clear(); new MutationObserver(clear).observe(document.body, { childList: true, subtree: true });
  typeof dismissHelp === 'function' && dismissHelp();
})()"""
