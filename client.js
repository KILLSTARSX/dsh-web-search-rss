/**
 * dsh-web-search-rss - browser half: one page under Settings.
 *
 * Convention (from the host's settings-page sample):
 *   1. client bundle is NOT ESM: window.__ModuleLoader__.load({ id, factory })
 *   2. Settings entry: slots.inject('settings.section', ...), label is the left nav item
 *   3. Host side opens /api/web-search-rss; this page only does fetch
 *
 * Author mark: KILL-STAR SX / https://github.com/KILLSTARSX
 */
window.__ModuleLoader__.load({
  id: 'dsh-web-search-rss',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const API = '/api/web-search-rss'

    const asJson = async (res) => {
      if (res.ok) return res.json()
      throw new Error('HTTP ' + res.status)
    }
    const jget = (p) => fetch(API + p, { credentials: 'same-origin' }).then(asJson)
    const jpost = (p, body) => fetch(API + p, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    }).then(asJson)

    const CSS = [
      '[data-wsr-page]{display:flex;flex-direction:column;gap:18px;padding:2px 2px 8px;max-width:680px;}',
      '[data-wsr-sec]{display:flex;flex-direction:column;gap:8px;}',
      '[data-wsr-h]{font-size:11px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-label-tertiary,#9aa0a6);}',
      '[data-wsr-note]{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,#9aa0a6);}',
      '[data-wsr-note][data-warn]{color:#d97706;}',
      '[data-wsr-row]{display:flex;align-items:center;gap:10px;font-size:13px;}',
      '[data-wsr-grow]{flex:1;min-width:0;}',
      '[data-wsr-seg]{display:flex;gap:6px;}',
      '[data-wsr-seg] button{flex:1;padding:6px 0;border-radius:8px;cursor:pointer;font-size:12px;border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.28));background:transparent;color:inherit;}',
      '[data-wsr-seg] button[data-on]{background:#3b82f6;border-color:#3b82f6;color:#fff;}',
      '[data-wsr-seg] button small{display:block;font-size:10px;opacity:.75;margin-top:2px;}',
      '[data-wsr-in]{width:100%;box-sizing:border-box;padding:8px 10px;border-radius:8px;font:inherit;font-size:13px;color:inherit;border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.28));background:var(--dsw-alias-bg-base,transparent);}',
      '[data-wsr-num]{width:80px;padding:6px 10px;border-radius:8px;font:inherit;font-size:13px;color:inherit;border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.28));background:var(--dsw-alias-bg-base,transparent);}',
      '[data-wsr-btn]{padding:7px 14px;border-radius:8px;cursor:pointer;font:inherit;font-size:13px;border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.28));background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));color:inherit;}',
      '[data-wsr-btn][disabled]{opacity:.5;cursor:default;}',
      '[data-wsr-out]{padding:10px 12px;border-radius:10px;font-size:12px;line-height:20px;white-space:pre-wrap;background:var(--dsw-alias-bg-hover,rgba(128,128,128,.10));max-height:260px;overflow:auto;}',
      '[data-wsr-card]{padding:12px 14px;border-radius:12px;display:flex;flex-direction:column;gap:10px;border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.22));}',
      '[data-wsr-chrow]{display:flex;align-items:center;gap:8px;font-size:13px;flex-wrap:wrap;}',
      '[data-wsr-chrow] small{font-size:11px;color:var(--dsw-alias-label-tertiary,#9aa0a6);}',
      '[data-wsr-sel]{padding:6px 8px;border-radius:8px;font:inherit;font-size:13px;color:inherit;border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.28));background:var(--dsw-alias-bg-base,transparent);}',
    ].join('\n')

    function Seg(props) {
      return h('div', { 'data-wsr-seg': '' }, (props.options || []).map((opt) =>
        h('button', {
          key: opt.id,
          'data-on': props.value === opt.id ? '' : undefined,
          onClick: () => props.onChange(opt.id),
        }, opt.label, h('small', null, opt.note || ''))))
    }

    function Check(props) {
      return h('label', { 'data-wsr-row': '' },
        h('input', {
          type: 'checkbox',
          checked: !!props.value,
          disabled: !!props.disabled,
          onChange: (e) => props.onChange(e.target.checked),
        }),
        h('span', { 'data-wsr-grow': '' }, props.label),
        props.note ? h('span', { 'data-wsr-note': '' }, props.note) : null)
    }

    function Panel() {
      const [st, setSt] = React.useState(null)
      const [draft, setDraft] = React.useState(null)
      const [busy, setBusy] = React.useState('')
      const [msg, setMsg] = React.useState('')
      const [bad, setBad] = React.useState(false)
      const [loadErr, setLoadErr] = React.useState('')
      const [trusted, setTrusted] = React.useState('')
      const [probeQuery, setProbeQuery] = React.useState('github official site')
      const [probeOut, setProbeOut] = React.useState(null)
      const [vetText, setVetText] = React.useState('https://github.com/microsoft/winget-pkgs\nhttps://micros0ft-update.zip/\nhttps://bit.ly/3abc')
      const [vetOut, setVetOut] = React.useState(null)
      const [chOpen, setChOpen] = React.useState('')
      const [chDraft, setChDraft] = React.useState({})
      const [chOut, setChOut] = React.useState(null)
      const [apiQuery, setApiQuery] = React.useState('')
      const alive = React.useRef(true)
      const trustedTouched = React.useRef(false)
      React.useEffect(() => () => { alive.current = false }, [])
      const view = draft || st

      const load = React.useCallback(async () => {
        try {
          const s = await jget('/status')
          if (alive.current) {
            setSt(s)
            setLoadErr('')
            if (!trustedTouched.current) setTrusted(s.trustedDomainsUrl || '')
          }
        } catch (e) {
          if (alive.current) {
            setMsg('读状态失败：' + e.message)
            setBad(true)
            setLoadErr(String(e && e.message ? e.message : e))
          }
        }
      }, [])
      React.useEffect(() => { load() }, [load])

      const save = async (patch) => {
        const before = view || {}
        setDraft({ ...before, ...patch })
        setBusy('save')
        setMsg('')
        try {
          const s = await jpost('/config', patch)
          if (!alive.current) return
          setSt(s)
          setDraft(null)
          setMsg('已保存，立刻生效')
          setBad(false)
        } catch (e) {
          if (!alive.current) return
          setDraft(null)
          setMsg('保存失败：' + e.message)
          setBad(true)
        } finally {
          if (alive.current) setBusy('')
        }
      }

      const detect = async () => {
        setBusy('detect')
        setMsg('')
        try {
          const r = await jpost('/detect', {})
          if (!alive.current) return
          await load()
          setMsg(r.external ? '检测到可连外网环境：优先 google / bing' : '未检测到外网环境：默认 cn.bing')
          setBad(false)
        } catch (e) {
          if (alive.current) { setMsg('检测失败：' + e.message); setBad(true) }
        } finally {
          if (alive.current) setBusy('')
        }
      }

      const probe = async () => {
        setBusy('probe')
        setMsg('')
        try {
          const r = await jpost('/probe', { query: probeQuery })
          if (alive.current) setProbeOut(r)
        } catch (e) {
          if (alive.current) { setMsg('测试搜索失败：' + e.message); setBad(true) }
        } finally {
          if (alive.current) setBusy('')
        }
      }

      const vet = async () => {
        setBusy('vet')
        setMsg('')
        try {
          const urls = String(vetText || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 20)
          const r = await jpost('/vet-urls', { urls: urls })
          if (alive.current) setVetOut(r)
        } catch (e) {
          if (alive.current) { setMsg('鉴别失败：' + e.message); setBad(true) }
        } finally {
          if (alive.current) setBusy('')
        }
      }

      const channelsOf = () => (view && view.channels) || []
      const editedChannels = (onlyId) => channelsOf().map((c) => (onlyId === undefined || c.id === onlyId
        ? { ...c, ...(chDraft[c.id] || {}) }
        : c))
      const patchChannel = (id, patch) => setChDraft((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...patch } }))
      const toggleChannel = (id, on) => save({
        apiChannels: channelsOf().map((c) => (c.id === id ? { ...c, enabled: on } : { ...c, ...(chDraft[c.id] || {}) })),
      })
      const saveChannel = (id) => {
        const channels = editedChannels()
        setChDraft((prev) => { const next = { ...prev }; delete next[id]; return next })
        save({ apiChannels: channels })
      }
      const testChannel = async (id) => {
        setBusy('ch:' + id)
        setMsg('')
        try {
          const r = await jpost('/channel-test', { query: apiQuery, channelId: id, draft: editedChannels() })
          if (!alive.current) return
          setChOut(r)
          if (r.ok) {
            setMsg('频道可用：' + ((r.channel && r.channel.label) || id) + '，' + (r.sources || []).length + ' 条')
            setBad(false)
          } else {
            setMsg('测试失败：' + r.error)
            setBad(true)
          }
        } catch (e) {
          if (alive.current) { setMsg('测试失败：' + e.message); setBad(true) }
        } finally {
          if (alive.current) setBusy('')
        }
      }

      if (!view) {
        return h('div', { 'data-wsr-page': '', 'data-wsr-fail': '' },
          h('div', { 'data-wsr-h': '' }, loadErr ? '设置接口没能连上' : '正在读取设置…'),
          loadErr ? h('div', { 'data-wsr-note': '' }, '宿主没挂上 /api/web-search-rss：' + loadErr + '。先确认插件在宿主里加载成功，再点重试。') : null,
          loadErr ? h('div', { 'data-wsr-row': '' },
            h('button', { 'data-wsr-btn': '', onClick: () => { setLoadErr(''); load() } }, '重试')) : null)
      }

      const engines = (view.engines || []).map((e) => ({
        id: e.id, label: e.labelZh || e.label, note: e.id === 'cn-bing' ? '默认' : '',
      }))
      const net = view.network || {}
      const reasons = net.reasons || []
      const presets = view.channelPresets || []
      const presetOf = (id) => presets.find((p) => p.id === id) || {}
      const enabledChannel = channelsOf().find((c) => c.enabled && c.id !== 'custom') || channelsOf().find((c) => c.enabled)
      const enabledChannels = channelsOf().filter((c) => c.enabled)
      const enabledNames = enabledChannels.map((c) => presetOf(c.id).label || c.id)
      const rssFallback = view.apiFallbackOnLowQuality !== false

      const builtins = view.builtinProviders || []
      const builtinNote = builtins.length > 0
        ? '宿主可用：' + builtins.map((p) => (p.title || p.id) + (p.available === false ? '（当前不可用）' : '')).join('、')
        : '宿主没有可借用的内置搜索，去插件页确认它已加载'

      const channelCard = (ch) => {
        const preset = presetOf(ch.id)
        const edits = chDraft[ch.id] || {}
        const eff = { ...preset, ...ch, ...edits }
        const open = chOpen === ch.id
        const hosted = preset.kind === 'host-builtin'
        const needsKey = preset.needsKey !== false && !hosted
        const hasKey = eff.hasKey === true || (typeof edits.apiKey === 'string' && edits.apiKey.length > 0)
        const state = hosted
          ? (builtins.some((p) => p.available !== false) ? (eff.enabled ? '已启用，不用 Key' : '未启用') : '宿主内置不可用')
          : !eff.baseURL ? '缺地址'
            : needsKey && !hasKey ? '缺 Key'
              : (eff.enabled ? '已启用' : '已配置，未启用')
        const field = (label, node) => h('div', { 'data-wsr-sec': '' }, h('small', { 'data-wsr-note': '' }, label), node)
        const textIn = (key, placeholder, type) => h('input', {
          'data-wsr-in': '', type: type || 'text', value: eff[key] || '', placeholder: placeholder || '',
          onChange: (e) => patchChannel(ch.id, { [key]: e.target.value }),
        })
        const configFields = hosted
          ? [h('div', { 'data-wsr-note': '' }, builtinNote)]
          : [
            field('接口地址', textIn('baseURL', preset.baseURL || '')),
            field('API Key（留空则沿用已保存的 Key 或下面的环境变量）',
              textIn('apiKey', ch.hasKey ? '已保存 ' + (ch.keyPreview || '') + '，留空不改' : '粘贴 Key', 'password')),
            field('密钥环境变量名', textIn('apiKeyEnv', preset.apiKeyEnv || '')),
            ch.id === 'custom' ? field('请求方法', h('select', {
              'data-wsr-sel': '', value: eff.method || 'GET',
              onChange: (e) => patchChannel(ch.id, { method: e.target.value }),
            }, h('option', { value: 'GET' }, 'GET'), h('option', { value: 'POST' }, 'POST'))) : null,
            ch.id === 'custom' ? field('鉴权头（留空用 Authorization）', textIn('authHeader', 'Authorization')) : null,
            ch.id === 'custom' ? field('取值路径（点号，如 data.items）', textIn('resultsPath', 'results')) : null,
            ch.id === 'custom' ? field('字段名：标题 / 链接 / 摘要', h('div', { 'data-wsr-row': '' },
              h('input', { 'data-wsr-in': '', value: eff.titleKey || '', placeholder: 'title', onChange: (e) => patchChannel(ch.id, { titleKey: e.target.value }) }),
              h('input', { 'data-wsr-in': '', value: eff.urlKey || '', placeholder: 'url', onChange: (e) => patchChannel(ch.id, { urlKey: e.target.value }) }),
              h('input', { 'data-wsr-in': '', value: eff.snippetKey || '', placeholder: 'snippet', onChange: (e) => patchChannel(ch.id, { snippetKey: e.target.value }) }))) : null,
            ch.id === 'custom' ? field('POST 请求体模板（用 {query} / {max} 占位）', h('textarea', {
              'data-wsr-in': '', rows: 3, value: eff.bodyTemplate || '',
              onChange: (e) => patchChannel(ch.id, { bodyTemplate: e.target.value }),
            })) : null,
          ].filter(Boolean)
        return h('div', { key: ch.id, 'data-wsr-chrow': '' },
          h('input', { type: 'checkbox', checked: !!eff.enabled, onChange: (e) => toggleChannel(ch.id, e.target.checked) }),
          h('span', { 'data-wsr-grow': '' }, eff.label || ch.id, h('small', null, ' · ' + state)),
          h('button', { 'data-wsr-btn': '', onClick: () => setChOpen(open ? '' : ch.id) }, open ? '收起' : (hosted ? '说明' : '配置')),
          h('button', { 'data-wsr-btn': '', disabled: busy === 'ch:' + ch.id, onClick: () => testChannel(ch.id) }, '测试'),
          open ? h('div', { 'data-wsr-card': '', style: { flexBasis: '100%' } },
            configFields,
            h('div', { 'data-wsr-row': '' },
              hosted ? null : h('button', { 'data-wsr-btn': '', disabled: busy === 'save', onClick: () => saveChannel(ch.id) }, '保存频道'),
              h('span', { 'data-wsr-note': '' }, preset.note || ''))
          ) : null)
      }

      return h('div', { 'data-wsr-page': '' },
        h('div', { 'data-wsr-sec': '' },
          h('div', { 'data-wsr-h': '' }, '搜索通道'),
          h(Check, { label: '优先走 RSS（免 Key）', value: view.useRss, onChange: (v) => save({ useRss: v }) }),
          h('div', { 'data-wsr-note': '' }, view.useRss
            ? '先抓 cn.bing / bing / google，不需要 Key。'
            : '直接走 API：' + (enabledChannel ? (presetOf(enabledChannel.id).label || enabledChannel.id) : '没有启用的频道') + '。默认借 DSH 已注册的搜索，按你自己的账号计费。'),
          view.useRss ? h('div', { 'data-wsr-sec': '' },
            h(Check, {
              label: 'RSS 不够用时改试 API 频道', value: rssFallback,
              onChange: (v) => save({ apiFallbackOnLowQuality: v }),
            }),
            h('div', { 'data-wsr-row': '' },
              h('span', { 'data-wsr-grow': '' }, 'RSS 最少返回条数'),
              h('input', {
                'data-wsr-num': '', type: 'number', min: 1, max: 20, disabled: !rssFallback,
                value: view.rssMinResults,
                onChange: (e) => save({ rssMinResults: Number(e.target.value) }),
              })),
            h('div', { 'data-wsr-note': '' }, rssFallback
              ? '抓取失败、结果少于这个数，或者和查询不沾边时，按顺序试已启用的 API 频道：' + (enabledNames.length > 0 ? enabledNames.join('、') : '一个都没启用，会保留 RSS 的结果') + '。改走 API 后按该频道的价格计费。'
              : '只用 RSS，不调用任何 API 频道。')) : null,
          !view.useRss ? h(Check, {
            label: 'API 全部失败时回退 RSS', value: view.apiFallbackToRss,
            onChange: (v) => save({ apiFallbackToRss: v }),
          }) : null,
          !view.useRss ? h('div', { 'data-wsr-row': '' },
            h('input', {
              'data-wsr-in': '', value: apiQuery, placeholder: '测试用的搜索词',
              onChange: (e) => setApiQuery(e.target.value),
            })) : null,
          !view.useRss ? channelsOf().map(channelCard) : null,
          !view.useRss && chOut ? h('div', { 'data-wsr-out': '' },
            (chOut.ok
              ? '可用：' + ((chOut.channel && chOut.channel.label) || '') + '（凭证：' + (chOut.keySource === 'host' ? '宿主自带' : chOut.keySource || '无') + '）'
              : '失败：' + chOut.error) +
            ((chOut.sources || []).slice(0, 5).map((s) => '\n' + (s.title || '') + '\n' + s.url).join(''))) : null),

        h('div', { 'data-wsr-sec': '' },
          h('div', { 'data-wsr-h': '' }, '搜索引擎（仅这三个）'),
          h('div', { 'data-wsr-note': '' }, '不接入广告多的国内引擎和浏览器引擎。选 bing / google 会固定优先；保持 cn.bing 则由自动检测决定顺序。'),
          h(Seg, { options: engines, value: view.engine, onChange: (id) => save({ engine: id }) })),

        h('div', { 'data-wsr-sec': '' },
          h(Check, { label: '自动判断网络环境', value: view.autoNetwork, onChange: (v) => save({ autoNetwork: v }) }),
          h('div', { 'data-wsr-note': '' },
            (net.external ? '检测到代理 / 虚拟网卡：优先 google → bing → cn.bing' : '未检测到外网环境：cn.bing → bing → google') +
            '（当前顺序：' + (view.effectiveOrder || []).join(' → ') + '）'),
          h('div', { 'data-wsr-row': '' },
            h('button', { 'data-wsr-btn': '', disabled: busy === 'detect', onClick: detect }, '重新检测网络'),
            reasons.length ? h('span', { 'data-wsr-note': '' }, reasons.join('；')) : null)),

        h('div', { 'data-wsr-sec': '' },
          h(Check, { label: '广告屏蔽规则', value: view.blockAds, onChange: (v) => save({ blockAds: v }) }),
          h('div', { 'data-wsr-note': '' }, '已内置 ' + (view.adRuleCount || 0) + ' 条规则：广告主机、点击跳转路径、click-id 参数、必应 / 谷歌广告位。')),

        h('div', { 'data-wsr-sec': '' },
          h(Check, { label: '官网域名库鉴别', value: view.checkOfficial, onChange: (v) => save({ checkOfficial: v }) }),
          h(Check, {
            label: '严格模式：丢弃库外域名', value: view.strictOfficial,
            disabled: !view.checkOfficial, onChange: (v) => save({ strictOfficial: v }),
          }),
          h('div', { 'data-wsr-note': '' }, '库内 ' + (view.seedCount || 0) + ' 个官方域名直接放行并加权；库外按 punycode / 仿冒拼写 / 可疑后缀 / 短链 / IP 字面量鉴别并降权。'),
          h('div', { 'data-wsr-row': '' },
            h('input', {
              'data-wsr-in': '', value: trusted,
              placeholder: '可选：远端域名库 URL（Tranco / winget 派生，默认留空）',
              onChange: (e) => { trustedTouched.current = true; setTrusted(e.target.value) },
            }),
            h('button', { 'data-wsr-btn': '', disabled: busy === 'save', onClick: () => { trustedTouched.current = false; save({ trustedDomainsUrl: trusted.trim() }) } }, '保存')),
          h('div', { 'data-wsr-note': '' }, '已载入 ' + (view.extraDomainCount || 0) + ' 个远端域名' + (view.trustedSource ? '（' + view.trustedSource + '）' : '（未启用）'))),

        h('div', { 'data-wsr-sec': '' },
          h('div', { 'data-wsr-h': '' }, '搜索行为'),
          h(Check, { label: '中文查询翻译桥', value: view.translate, onChange: (v) => save({ translate: v }) }),
          h('div', { 'data-wsr-row': '' },
            h('span', { 'data-wsr-grow': '' }, '默认返回条数'),
            h('input', {
              'data-wsr-num': '', type: 'number', min: 1, max: 20, value: view.maxResults,
              onChange: (e) => save({ maxResults: Number(e.target.value) }),
            }))),

        h('div', { 'data-wsr-sec': '' },
          h(Check, { label: '调试模式（显示最近诊断）', value: view.debug, onChange: (v) => save({ debug: v }) }),
          view.debug ? h('div', { 'data-wsr-card': '' },
            h('div', { 'data-wsr-row': '' },
              h('input', { 'data-wsr-in': '', value: probeQuery, onChange: (e) => setProbeQuery(e.target.value) }),
              h('button', { 'data-wsr-btn': '', disabled: busy === 'probe', onClick: probe }, '测试搜索')),
            probeOut ? h('div', { 'data-wsr-out': '' },
              (probeOut.error ? '失败：' + probeOut.error + '\n' : '') +
              '返回 ' + (probeOut.sources || []).length + ' 条\n' +
              JSON.stringify(probeOut.diagnostics, null, 2)) : null,
            h('div', { 'data-wsr-h': '' }, '网址鉴别（每行一个）'),
            h('textarea', { 'data-wsr-in': '', rows: 3, value: vetText, onChange: (e) => setVetText(e.target.value) }),
            h('div', { 'data-wsr-row': '' },
              h('button', { 'data-wsr-btn': '', disabled: busy === 'vet', onClick: vet }, '鉴别这些网址')),
            vetOut ? h('div', { 'data-wsr-out': '' }, (vetOut.results || []).map((r) =>
              r.url + ' -> ' + r.verdict + ' (' + (r.reasons || []).join('、') + ')').join('\n')) : null,
            h('div', { 'data-wsr-h': '' }, '最近诊断'),
            h('div', { 'data-wsr-out': '' }, (view.diagnostics || []).length
              ? (view.diagnostics || []).map((d) => JSON.stringify(d)).join('\n')
              : '（暂无）')) : null),

        msg ? h('div', { 'data-wsr-note': '', 'data-warn': bad ? '' : undefined }, msg) : null,
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const style = document.createElement('style')
        style.setAttribute('data-plugin-css', 'dsh-web-search-rss')
        style.textContent = CSS
        document.head.appendChild(style)
        if (typeof ctx.effect === 'function') {
          ctx.effect(() => () => style.remove(), 'dsh-web-search-rss: 设置页样式')
        }
        const slots = (typeof ctx.get === 'function' ? ctx.get('slots') : undefined) || ctx.slots
        if (!slots) return
        slots.inject('settings.section', () => slots.register(
          { name: 'settings.section', id: 'web-search-rss', order: 35, label: '联网搜索' },
          () => h(Panel),
        ))
      },
    }
  },
})
