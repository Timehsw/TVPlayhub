"""Black-box acceptance. Only the generated loopback TLS URL is used by clients."""
import http.cookiejar
import json
import ssl
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import build_opener, HTTPSHandler, HTTPCookieProcessor, ProxyHandler, Request


def check(condition, description):
    if not condition:
        raise AssertionError(description)
    print('PASS', description, flush=True)


class Client:
    def __init__(self, origin, cert):
        self.origin = origin
        self.cookies = http.cookiejar.CookieJar()
        self.http = build_opener(ProxyHandler({}), HTTPCookieProcessor(self.cookies),
                                 HTTPSHandler(context=ssl.create_default_context(cafile=str(cert))))

    def request(self, path, method='GET', data=None, expected=(200, 201, 204)):
        body = None if data is None else json.dumps(data).encode()
        req = Request(self.origin + path, data=body, method=method,
                      headers={'Content-Type': 'application/json', 'Origin': self.origin, 'Accept': 'application/json'})
        try:
            response = self.http.open(req, timeout=100)
        except HTTPError as error:
            response = error
        with response:
            raw = response.read().decode()
            if response.status not in expected:
                raise AssertionError(f'{method} {path}: HTTP {response.status}, expected {expected}: {raw[:250]}')
            return json.loads(raw) if raw else {}

    def login(self, user, password):
        return self.request('/api/auth/login', 'POST', {'username': user, 'password': password})


def current(client):
    return client.request('/api/catalog/current')


def search_title(client):
    catalog = current(client)
    uid = catalog['sites'][0].get('uid') or catalog['sites'][0]['key']
    result = client.request('/api/source/' + quote(uid, safe='') + '/search?wd=' + quote('QA星河'))
    return result['list'][0]['vod_name']


def seed(origin, cert, password):
    admin, alice, bob, visitor = [Client(origin, cert) for _ in range(4)]
    auth = '/api/auth/'
    admin_users = '/api/admin/users'
    sources = '/api/admin/sources'
    history = '/api/me/history'
    setup = {'username': 'qa-admin', 'password': password}
    check(admin.request(auth+'status')['initialized'] is False, 'empty volume requires setup')
    visitor.request(history, expected=(401,))
    visitor.request(auth+'setup', 'POST', dict(setup, password=''), expected=(400,))
    admin.request(auth+'setup', 'POST', setup)
    visitor.request(auth+'setup', 'POST', setup, expected=(409,))
    check(admin.request(auth+'status')['user']['role'] == 'admin', 'one-time deployment initialization')
    for username in ('qa-alice', 'qa-bob'):
        admin.request(admin_users, 'POST', {'username': username, 'password': password})
    alice.login('qa-alice', password)
    bob.login('qa-bob', password)
    alice.request(admin_users, expected=(403,))
    bob.request(sources, expected=(403,))
    check(alice.request(auth+'status')['user']['username'] == 'qa-alice' and
          bob.request(auth+'status')['user']['username'] == 'qa-bob', 'independent role-restricted sessions')

    def add(tag):
        url = f'http://fixture:9090/{tag}/config.json'
        check(admin.request(sources+'/validate', 'POST', {'url': url})['siteCount'] == 1, f'validate fixture {tag}')
        data = admin.request(sources, 'POST', {'name': 'QA-'+tag, 'url': url})
        return next(s['id'] for s in data['sources'] if s['url'] == url)

    source_a = add('A')
    admin.request(f'{sources}/{source_a}/activate', 'POST', {})
    source_b = add('B')
    check(search_title(alice) == search_title(bob) == 'QA星河-A', 'saving B leaves A active for both accounts')
    checked = admin.request(f'{sources}/{source_b}/sites')
    check(len(checked['sites']) == 1 and current(alice)['id'] == source_a, 'previewing B preserves the public catalogue')
    admin.request(f'{sources}/{source_b}/activate', 'POST', {})
    check(search_title(alice) == search_title(bob) == 'QA星河-B', 'same sessions search B after global switch')
    old_site = admin.request(f'{sources}/{source_a}/sites')['sites'][0]
    probe = admin.request(f'{sources}/{source_a}/probe', 'POST', {'key': old_site.get('uid') or old_site['key'], 'keywords': 'QA星河'})
    check(probe['status'] == 'playable' and probe['checkedAt'] > 0 and search_title(bob) == 'QA星河-B',
          'probing inactive A reads real HLS data and keeps B active')
    admin.request(f'{sources}/{source_b}', 'DELETE', expected=(400,409))
    admin.request(sources+'/validate', 'POST', {'url':'http://fixture:9090/missing.json'}, expected=(400,422,502))
    check(search_title(alice) == 'QA星河-B', 'invalid config and removal of active package leave B available')
    snapshot = current(alice)
    site = snapshot['sites'][0]
    route = '/api/source/' + quote(site.get('uid') or site['key'], safe='')
    detail = alice.request(route+'/detail?id=qa-series')['list'][0]
    episode = detail['vod_play_url'].split('#')[1].split('$', 1)[1]
    play = route+'/play?flag='+quote(detail['vod_play_from'])+'&id='+quote(episode, safe='')
    bob.request(play, expected=(403,))
    returned = alice.request(play)
    check(returned.get('url') == episode, 'episode permission is bound to the session that viewed its detail')
    watch = {'packageId': source_b, 'sourceUid': site.get('uid') or site['key'], 'vodId': 'qa-seed',
             'episodeName': '第2集', 'episodeIndex': 1, 'currentTime': 12.5, 'title': '仅甲的验收记录'}
    alice.request(history+'/watch', 'PUT', watch)
    alice.request(history+'/search', 'POST', {'keyword': '仅甲的验收搜索'})
    check(alice.request(history)['watchHistory'][0]['currentTime'] == 12.5 and
          not bob.request(history)['watchHistory'] and '仅甲的验收搜索' not in bob.request(history)['searchHistory'],
          'private history and fractional playback progress')
    bob_id = next(u['id'] for u in admin.request(admin_users)['users'] if u['username'] == 'qa-bob')
    admin.request(f'{admin_users}/{bob_id}', 'PATCH', {'enabled': False})
    bob.request(history, expected=(401,))
    check(True, 'disabling Bob invalidates his existing session')
    return source_b


def verify_restored(origin, cert, password, source_id, label):
    alice, bob = Client(origin, cert), Client(origin, cert)
    check(alice.request('/api/auth/status')['initialized'] is True, label+' keeps setup closed')
    alice.login('qa-alice', password)
    check(current(alice)['id'] == source_id and search_title(alice) == 'QA星河-B', label+' retains selected source and search')
    h = alice.request('/api/me/history')
    check(any(w['vodId'] == 'qa-seed' and w['currentTime'] == 12.5 for w in h['watchHistory']) and
          '仅甲的验收搜索' in h['searchHistory'], label+' retains personal episode/progress/search history')
    bob.request('/api/auth/login', 'POST', {'username': 'qa-bob', 'password': password}, expected=(401,))
    check(True, label+' retains disabled account state')
