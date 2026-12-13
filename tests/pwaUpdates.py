"""Real service-worker lifecycle checks in an isolated browser/local fixture.
Run with: python3 Holes_Client/tests/pwaUpdates.py
Requires Python Playwright and Chromium; no game server or player data is used.
"""
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright

GAME = Path(__file__).resolve().parents[1] / 'game'
sw_source = (GAME / 'sw.js').read_text()
base_version = int(re.search(r'const CACHE_VERSION = (\d+)', sw_source)[1])
state = {'version': base_version, 'reject_worker': False}

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        code = 200
        mime = 'application/javascript'
        if self.path == '/game/sw.js':
            code = 503 if state['reject_worker'] else 200
            body = re.sub(r'const CACHE_VERSION = \d+', f"const CACHE_VERSION = {state['version']}", sw_source)
        elif self.path == '/game/sw-register.js':
            body = (GAME / 'sw-register.js').read_text()
        elif self.path == '/game/fixture.js':
            body = "sessionStorage.boots=String(Number(sessionStorage.boots||0)+1);window.gameState='playing';"
        elif self.path in ['/game/', '/game/index.html']:
            mime = 'text/html'
            body = '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><script src="fixture.js"></script><script defer src="sw-register.js"></script></head><body style="background:#201b18;color:#f5deb3"><h1>Holes</h1><p>Game session</p></body></html>'
        else:
            # The production worker precaches these paths; their content is not
            # executed in this minimal page and no external requests are needed.
            body = '/* cached fixture asset */'
        self.send_response(code)
        self.send_header('Content-Type', mime)
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body.encode())

server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/game/index.html'

def boots(page):
    return page.evaluate('Number(sessionStorage.boots)')

def ready(page):
    page.wait_for_function('window.swReady !== undefined')
    page.evaluate('async () => await window.swReady')
    page.wait_for_function('navigator.serviceWorker.controller !== null')

def worker_version(page):
    return page.evaluate('''() => new Promise(resolve => {
      const channel=new MessageChannel();
      channel.port1.onmessage=e=>{channel.port1.close();resolve(e.data.version);};
      navigator.serviceWorker.controller.postMessage({type:'GET_VERSION'},[channel.port2]);
    })''')

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={'width': 390, 'height': 844})
        errors = []
        context.on('page', lambda page: page.on('pageerror', lambda error: errors.append(str(error))))
        first = context.new_page()
        first.goto(url)
        ready(first)
        assert boots(first) == 1
        assert first.locator('#pwa-update-banner').count() == 0
        assert worker_version(first) == base_version

        second = context.new_page()
        second.goto(url)
        ready(second)
        state['version'] = base_version + 1
        first.evaluate('async () => await (await navigator.serviceWorker.getRegistration()).update()')
        for page in [first, second]:
            page.wait_for_function("document.querySelector('#pwa-update-message')?.textContent.includes('version ' + " + str(state['version']) + ')')
            assert page.locator('#pwa-update-banner').count() == 1
            assert boots(page) == 1
            assert worker_version(page) == base_version

        first.bring_to_front()
        first.locator('#pwa-dismiss-btn').click()
        assert not first.locator('#pwa-update-banner').is_visible()
        assert first.locator('#pwa-update-reopen').is_visible()
        context.set_offline(True)
        first.evaluate("window.dispatchEvent(new Event('focus'))")
        assert boots(first) == 1
        first.locator('#pwa-update-reopen').click()
        assert first.locator('#pwa-update-btn').evaluate('el => el === document.activeElement')
        bounds = first.locator('#pwa-update-banner').bounding_box()
        assert bounds['x'] >= 0 and bounds['x'] + bounds['width'] <= 390
        assert first.locator('#pwa-update-btn').bounding_box()['height'] >= 44
        first.screenshot(path='/tmp/holes-pwa-update.png')
        first.locator('#pwa-dismiss-btn').click()
        context.set_offline(False)

        second.bring_to_front()
        second.locator('#pwa-update-btn').click()
        second.wait_for_function('Number(sessionStorage.boots) === 2')
        ready(second)
        assert worker_version(second) == base_version + 1
        first.wait_for_function('navigator.serviceWorker.controller.state === "activated"')
        assert worker_version(first) == base_version + 1
        assert boots(first) == 1, 'An update in another tab must not reload this game'
        assert first.locator('#pwa-update-banner').count() == 1
        first.bring_to_front()
        if first.locator('#pwa-update-reopen').is_visible():
            first.locator('#pwa-update-reopen').click()
        first.locator('#pwa-update-btn').click()
        first.wait_for_function('Number(sessionStorage.boots) === 2')
        ready(first)

        state['version'] = base_version + 2
        first.evaluate('async () => await (await navigator.serviceWorker.getRegistration()).update()')
        first.wait_for_function('document.querySelector("#pwa-update-banner") !== null')
        third = context.new_page()
        third.goto(url)
        ready(third)
        third.wait_for_function("document.querySelector('#pwa-update-message')?.textContent.includes('version ' + " + str(state['version']) + ')')
        assert third.locator('#pwa-update-banner').count() == 1
        assert boots(third) == 1
        assert worker_version(third) == base_version + 1

        # Registration failure is nonfatal and resolves swReady without a prompt.
        state['reject_worker'] = True
        isolated = browser.new_context()
        failure = isolated.new_page()
        failure.goto(url)
        failure.wait_for_function('window.swReady !== undefined')
        assert failure.evaluate('async () => await window.swReady') is None
        assert failure.locator('#pwa-update-banner').count() == 0
        assert not errors, errors
        print(json.dumps({'firstInstallNoReload':True,'waitingVersionPrompt':True,'laterAndReopen':True,
          'offlineDeferral':True,'mobileFits':True,'acceptReloadsOnce':True,'otherTabNotReloaded':True,
          'alreadyWaitingOnLoad':True,'registrationFailureNonfatal':True,'pageErrors':errors,
          'screenshot':'/tmp/holes-pwa-update.png'}, indent=2))
        browser.close()
finally:
    server.shutdown()
    server.server_close()
