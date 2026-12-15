/**
 * dsh-vector-memory —— 浏览器半端（设置页）
 *
 * 在「设置」里注册一个「向量记忆」卡片：
 *  - 启用/关闭、embedding 接口地址、模型名、数据目录
 *  - 接口连接测试、模型列表获取与点选、模型连接测试
 *  - 按角色 / 按工作区 分配切换
 *  - 检索条数、相似度阈值、单条截断、最大条数
 *  - 记忆状态：每个 scope 的条数、字节、是否存在
 *  - 记忆迁移：导出全部、导入文件、显示操作记录
 *  - 未保存改动：橙色小点 + 提示，点保存才写入
 *
 * 调用 Host 半端的 /api/vector-memory/* 接口。
 *
 * 2026-12-04
 */

window.__ModuleLoader__.load({
  id: 'dsh-vector-memory',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const API = (() => {
      try { return new URL('api/vector-memory', document.baseURI).pathname } catch { return '/api/vector-memory' }
    })()

    const asJson = async (res) => {
      if (res.ok) return res.json()
      throw new Error('HTTP ' + res.status)
    }
    const jget = async (p) => asJson(await fetch(API + p, { credentials: 'same-origin' }))
    const jpost = async (p, body) => asJson(await fetch(API + p, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    }))

    const box = { border: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.1))', borderRadius: 10, padding: '14px 16px', marginBottom: 14 }
    const rowStyle = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '7px 0' }
    const labelStyle = { opacity: 0.75, fontSize: 13 }
    const btnStyle = (kind) => ({
      padding: '7px 14px', borderRadius: 8, cursor: 'pointer', fontSize: 13,
      border: '1px solid ' + (kind === 'primary' ? 'transparent' : 'var(--dsw-alias-line-1, rgba(0,0,0,.16))'),
      background: kind === 'primary' ? 'var(--dsw-alias-accent-1, #2f6df6)' : 'transparent',
      color: kind === 'primary' ? '#fff' : 'inherit',
    })
    const dot = { display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: '#ff9800', marginLeft: 6 }

    function Switch({ on, onChange, title }) {
      return h('button', {
        type: 'button', title, role: 'switch', 'aria-checked': !!on,
        onClick: () => onChange(!on),
        style: {
          width: 40, height: 23, borderRadius: 999, border: 0, cursor: 'pointer', position: 'relative',
          background: on ? 'var(--dsw-alias-accent-1, #2f6df6)' : 'rgba(0,0,0,.18)',
        },
      }, h('span', {
        style: {
          position: 'absolute', top: 3, left: on ? 20 : 3, width: 17, height: 17, borderRadius: '50%',
          background: '#fff', transition: 'left .15s', boxShadow: '0 1px 2px rgba(0,0,0,.2)',
        },
      }))
    }

    function Panel() {
      const fileRef = React.useRef(null)

      const [st, setSt] = React.useState(null)
      const [cfg, setCfg] = React.useState(null)
      const [form, setForm] = React.useState(null)
      const [dirty, setDirty] = React.useState(false)
      const [busy, setBusy] = React.useState('')
      const [msg, setMsg] = React.useState('')
      const [mig, setMig] = React.useState(null)
      const [models, setModels] = React.useState([])
      const [modelsOpen, setModelsOpen] = React.useState(false)
      const [testRes, setTestRes] = React.useState(null)
      const [migOpen, setMigOpen] = React.useState(false)

      const load = async () => {
        setBusy('status')
        try {
          const r = await jget('/status')
          setSt(r)
          const c = r.config || {}
          setCfg(c)
          setForm({ ...c })
          setDirty(false)
          setMsg(r.ok ? '' : (r.message || '读不到状态'))
        } catch (e) {
          setMsg('读状态出错：' + (e && e.message ? e.message : e))
        } finally { setBusy('') }
      }

      React.useEffect(() => { load() }, [])

      const setField = (k, v) => {
        setForm((prev) => ({ ...prev, [k]: v }))
        setDirty(true)
      }

      const isDirty = () => {
        if (!cfg || !form) return false
        const keys = ['enabled','embeddingEndpoint','embeddingModel','dataDir','allocation','topK','threshold','maxCharsPerHit','maxMemories']
        return keys.some(k => String(form[k]) !== String(cfg[k]))
      }

      const saveCfg = async () => {
        if (!form) return
        setBusy('save'); setMsg('')
        try {
          const r = await jpost('/config', form)
          if (r.config) {
            setCfg(r.config)
            setForm({ ...r.config })
            setDirty(false)
            setTestRes(null)
            setMsg(r.persisted ? '设置已保存并写入配置' : '设置已生效，但当前环境不能写入配置（改后重启会还原）')
          } else {
            setMsg('保存失败：未返回配置')
          }
        } catch (e) { setMsg('保存失败：' + (e && e.message ? e.message : e)) } finally { setBusy('') }
      }

      const testEndpoint = async (ep, md) => {
        setBusy('test'); setMsg('')
        try {
          const r = await jpost('/test-endpoint', { endpoint: ep, model: md })
          setTestRes(r)
          setMsg(r.ok ? '连接正常' : ('测试失败：' + (r.message || '')))
        } catch (e) { setMsg('测试出错：' + (e && e.message ? e.message : e)) } finally { setBusy('') }
      }

      const fetchModels = async () => {
        setBusy('models'); setMsg('')
        try {
          const r = await jget('/models')
          if (r.ok && Array.isArray(r.models)) {
            setModels(r.models)
            setModelsOpen(true)
            setMsg('获取到 ' + r.models.length + ' 个模型（' + r.url + '）')
          } else {
            setMsg('获取模型列表失败：' + (r.message || ''))
          }
        } catch (e) { setMsg('获取模型列表出错：' + (e && e.message ? e.message : e)) } finally { setBusy('') }
      }

      const pickModel = (name) => {
        setForm((prev) => ({ ...prev, embeddingModel: name }))
        setModelsOpen(false)
        setDirty(true)
        setMsg('已选模型：' + name)
      }

      const doExport = async () => {
        setBusy('export'); setMsg('')
        try {
          const r = await jpost('/export')
          if (!r.ok) { setMsg('导出失败：' + (r.message || '')); return }
          const blob = new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = 'vector-memory-export-' + new Date().toISOString().slice(0, 10) + '.json'
          document.body.appendChild(a)
          a.click()
          document.body.removeChild(a)
          URL.revokeObjectURL(url)
          setMig({ lastOp: '导出', lastAt: new Date().toISOString(), ok: true })
          setMsg('记忆已导出')
        } catch (e) { setMsg('导出失败：' + (e && e.message ? e.message : e)) } finally { setBusy('') }
      }

      const [importScope, setImportScope] = React.useState('workspace')
      const chooseFile = () => { fileRef.current && fileRef.current.click() }
      const doImport = async (file) => {
        setBusy('import'); setMsg('')
        try {
          const fd = new FormData()
          fd.append('file', file)
          fd.append('scope', importScope)
          const r = await asJson(await fetch(API + '/import', {
            method: 'POST', credentials: 'same-origin', body: fd
          }))
          if (!r.ok) { setMsg('导入失败：' + (r.message || '')); return }
          setMig({ lastOp: '导入', lastAt: new Date().toISOString(), ok: true })
          setMsg('记忆已导入 → ' + r.scope + '：新增 ' + r.added + ' 条，共 ' + r.total + ' 条')
          await load()
        } catch (e) { setMsg('导入失败：' + (e && e.message ? e.message : e)) } finally { setBusy('') }
      }

      const doReindex = async () => {
        setBusy('reindex'); setMsg('')
        try {
          const r = await jpost('/reindex')
          if (!r.ok) { setMsg('重建失败：' + (r.message || '')); return }
          setMsg('记忆索引已重建（' + r.scopes + ' 个 scope）')
          await load()
        } catch (e) { setMsg('重建失败：' + (e && e.message ? e.message : e)) } finally { setBusy('') }
      }

      const ok = st && st.ok
      const enabledOn = st && st.enabled !== false
      const scopes = ok ? (st.scopes || []) : []
      const cur = form || cfg || {}
      const notSaved = isDirty()

      const row = (label, value) => h('div', { style: rowStyle, key: label },
        h('span', { style: labelStyle }, label),
        h('span', null, value == null ? '—' : String(value)))

      const children = []

      children.push(
        h('h2', { key: 'h2', style: { fontSize: 18, margin: '0 0 6px' } }, '向量记忆'),
        h('p', { key: 'desc', style: { opacity: 0.72, fontSize: 13, margin: '0 0 14px' } },
          '按角色或按工作区区分的长期语义记忆。每轮对话自动检索相关片段并注入系统提示词。')
      )

      if (!enabledOn) {
        children.push(h('div', { key: 'off', style: { ...box, background: 'rgba(255,160,0,.08)', borderColor: 'rgba(255,160,0,.35)' } },
          h('p', { style: { margin: 0, fontSize: 13, opacity: 0.9 } },
            '插件当前处于「关闭」状态：自动检索与记忆写入都停了。把上面的「启用插件」打开并保存即可。')))
      }
      if (!ok) {
        children.push(h('div', { key: 'warn', style: { ...box, background: 'rgba(255,80,80,.08)', borderColor: 'rgba(255,80,80,.3)' } },
          h('p', { style: { margin: 0, fontSize: 13, opacity: 0.9 } },
            '无法连接 embedding 服务：', h('code', null, st && st.endpoint ? st.endpoint : '(未知)'),
            '，请先在设置里填正确地址，并确保本地 embedding 服务已启动（如 qwen3-embedding-0.6b @ 127.0.0.1:9080）。')))
      }

      // 基础设置
      const settingsChildren = []
      settingsChildren.push(
        h('div', { key: 'enabled', style: rowStyle },
          h('span', { style: labelStyle }, '启用插件'),
          h(Switch, { on: Boolean(cur.enabled), onChange: (v) => setField('enabled', v) })),
        h('div', { key: 'endpoint-row', style: { display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', flexWrap: 'wrap' } },
          h('span', { style: labelStyle }, 'Embedding 接口地址'),
          h('input', {
            value: cur.embeddingEndpoint || '',
            onChange: (e) => setField('embeddingEndpoint', e.target.value.trim()),
            placeholder: 'http://127.0.0.1:9080/v1/embeddings',
            style: { flex: 1, minWidth: 260, padding: '6px 8px', borderRadius: 8, border: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.16))', background: 'transparent', color: 'inherit' },
          }),
          h('button', {
            style: btnStyle('primary'),
            disabled: Boolean(busy) || !cur.embeddingEndpoint,
            onClick: () => testEndpoint(cur.embeddingEndpoint, cur.embeddingModel || ''),
          }, busy === 'test' ? '测试中…' : '测试连接')),
        h('div', { key: 'model-row', style: { display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', flexWrap: 'wrap' } },
          h('span', { style: labelStyle }, 'Embedding 模型名'),
          h('input', {
            value: cur.embeddingModel || '',
            onChange: (e) => setField('embeddingModel', e.target.value.trim()),
            placeholder: 'qwen3-embedding-0.6b',
            style: { flex: 1, minWidth: 260, padding: '6px 8px', borderRadius: 8, border: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.16))', background: 'transparent', color: 'inherit' },
          }),
          h('button', {
            style: btnStyle(),
            disabled: Boolean(busy) || !cur.embeddingEndpoint,
            onClick: fetchModels,
          }, busy === 'models' ? '获取中…' : '获取模型列表'),
          h('button', {
            style: btnStyle('primary'),
            disabled: Boolean(busy) || !cur.embeddingEndpoint || !cur.embeddingModel,
            onClick: () => testEndpoint(cur.embeddingEndpoint, cur.embeddingModel),
          }, busy === 'test' ? '测试中…' : '测试模型')),
        h('div', { key: 'model-picker', style: { padding: '7px 0', borderTop: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.1))', flexWrap: 'wrap', gap: 6, display: modelsOpen && models.length > 0 ? 'flex' : 'none' } },
          h('span', { style: { ...labelStyle, marginRight: 6 } }, '点选模型：'),
          ...models.map((m) => h('button', {
            key: 'model-' + m,
            style: { ...btnStyle(), padding: '4px 10px', fontSize: 12, whiteSpace: 'nowrap' },
            onClick: () => pickModel(m),
          }, m))),
        h('div', { key: 'datadir', style: rowStyle },
          h('span', { style: labelStyle }, '记忆数据目录'),
          h('input', {
            value: cur.dataDir || '',
            onChange: (e) => setField('dataDir', e.target.value.trim()),
            placeholder: '/vol1/@appshare/Harness/.dsh/agent-memory/vector-memory',
            style: { flex: 1, minWidth: 260, padding: '6px 8px', borderRadius: 8, border: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.16))', background: 'transparent', color: 'inherit' },
          })),
        h('div', { key: 'allocation', style: rowStyle },
          h('span', { style: labelStyle }, '记忆按什么区分'),
          h('select', {
            value: cur.allocation || 'workspace',
            onChange: (e) => setField('allocation', e.target.value),
            style: { width: 200, padding: '6px 8px', borderRadius: 8, border: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.16))', background: 'transparent', color: 'inherit' },
          },
            h('option', { value: 'workspace' }, '按工作区（同一工作区共享一份记忆，未装角色插件也可用）'),
            h('option', { value: 'role' }, '按角色（每个角色一份记忆，需装角色插件）'))),
        h('div', { key: 'grid', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginTop: 8 } },
          h('div', { key: 'topk' },
            h('span', { style: labelStyle }, '每轮检索条数'),
            h('input', {
              type: 'number', min: '1', max: '50',
              value: cur.topK || 5,
              onChange: (e) => setField('topK', Number(e.target.value) || 5),
              style: { width: 100, padding: '6px 8px', borderRadius: 8, border: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.16))', background: 'transparent', color: 'inherit' },
            })),
          h('div', { key: 'threshold' },
            h('span', { style: labelStyle }, '相似度阈值'),
            h('input', {
              type: 'number', step: '0.05', min: '0', max: '1',
              value: cur.threshold || 0.5,
              onChange: (e) => setField('threshold', Number(e.target.value) || 0.5),
              style: { width: 100, padding: '6px 8px', borderRadius: 8, border: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.16))', background: 'transparent', color: 'inherit' },
            })),
          h('div', { key: 'maxchars' },
            h('span', { style: labelStyle }, '单条截断字符'),
            h('input', {
              type: 'number', min: '100', max: '10000',
              value: cur.maxCharsPerHit || 1200,
              onChange: (e) => setField('maxCharsPerHit', Number(e.target.value) || 1200),
              style: { width: 100, padding: '6px 8px', borderRadius: 8, border: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.16))', background: 'transparent', color: 'inherit' },
            })),
          h('div', { key: 'maxmems' },
            h('span', { style: labelStyle }, '每条记忆最多条数'),
            h('input', {
              type: 'number', min: '100', max: '100000',
              value: cur.maxMemories || 5000,
              onChange: (e) => setField('maxMemories', Number(e.target.value) || 5000),
              style: { width: 100, padding: '6px 8px', borderRadius: 8, border: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.16))', background: 'transparent', color: 'inherit' },
            }))),
        h('div', { key: 'actions', style: { display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' } },
          h('button', {
            key: 'save',
            style: btnStyle(notSaved ? 'primary' : ''),
            disabled: Boolean(busy) || !notSaved,
            onClick: saveCfg,
          }, busy === 'save' ? '保存中…' : notSaved ? h('span', null, h('span', { style: dot }), ' 保存') : '保存'),
          h('button', { key: 'refresh', style: btnStyle(), disabled: Boolean(busy), onClick: load }, busy === 'status' ? '刷新中…' : '刷新状态'),
          h('button', { key: 'reindex', style: btnStyle(), disabled: Boolean(busy), onClick: doReindex }, busy === 'reindex' ? '重建中…' : '重建索引')),
        notSaved && h('p', { key: 'dirty', style: { marginTop: 8, fontSize: 12, opacity: 0.85, color: '#ff9800' } },
          h('span', { style: dot }), ' 有未保存的改动，点「保存」才会写入。')
      )
      children.push(h('div', { key: 'settings', style: box }, ...settingsChildren))

      // 测试结果
      if (testRes) {
        children.push(h('div', { key: 'testres', style: { ...box, marginTop: 8, padding: '10px 12px', fontSize: 13 } },
          h('p', { style: { margin: 0, opacity: 0.9 } },
            testRes.ok ? '✅ 接口连接正常' : '❌ 接口连接失败',
            '  ',
            h('code', null, `${testRes.endpoint || ''} / ${testRes.model || ''}`),
            testRes.dim ? '  向量维度：' + testRes.dim : '',
            testRes.message ? '  原因：' + testRes.message : ''
          )))
      }

      // 记忆状态
      const stateChildren = []
      stateChildren.push(h('h3', { key: 'state-title', style: { margin: '0 0 8px', fontSize: 15 } }, '记忆状态'))
      if (scopes.length === 0) {
        stateChildren.push(h('p', { key: 'state-empty', style: { opacity: 0.7, fontSize: 13 } }, '暂无记忆文件'))
      } else {
        const rows = scopes.map((s) => h('tr', { key: s.scope, style: { borderBottom: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.06))' } },
          h('td', { style: { padding: '6px 8px' } }, s.scope),
          h('td', { style: { padding: '6px 8px' } }, s.count),
          h('td', { style: { padding: '6px 8px' } }, s.bytes),
          h('td', { style: { padding: '6px 8px', fontSize: 12, opacity: 0.7 } }, s.exists ? s.file : '不存在')))
        stateChildren.push(h('table', { key: 'state-table', style: { width: '100%', borderCollapse: 'collapse', fontSize: 13 } },
          h('thead', null,
            h('tr', null,
              h('th', { style: { textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.1))' } }, 'Scope'),
              h('th', { style: { textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.1))' } }, '条数'),
              h('th', { style: { textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.1))' } }, '字节'),
              h('th', { style: { textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--dsw-alias-line-1, rgba(0,0,0,.1))' } }, '文件'))),
          h('tbody', null, rows)))
      }
      children.push(h('div', { key: 'state', style: box }, ...stateChildren))

      // 记忆迁移（默认折叠）
      const migChildren = []
      migChildren.push(h('h3', { key: 'mig-title', style: { margin: '0 0 8px', fontSize: 15 } }, '记忆迁移'))
      migChildren.push(h('div', {
        key: 'mig-notice',
        style: {
          padding: '10px 12px', borderRadius: 8, marginBottom: 10,
          background: 'rgba(46, 160, 67, 0.10)', border: '1px solid rgba(46, 160, 67, 0.35)',
          fontSize: 13, lineHeight: 1.6,
        }
      },
        h('strong', { style: { color: '#2ea043' } }, '本机记忆会自动读取，不用导入。'),
        h('span', null, ' 只有把记忆从其他机器搬过来时，才需要用下面的导出/导入。')
      ))
      migChildren.push(h('button', {
        key: 'mig-toggle',
        onClick: () => setMigOpen(!migOpen),
        style: { ...btnStyle(), marginBottom: migOpen ? 10 : 0 }
      }, (migOpen ? '收起' : '展开') + '导出/导入选项'))
      if (migOpen) {
        migChildren.push(h('p', { key: 'mig-desc', style: { opacity: 0.72, fontSize: 13, margin: '0 0 10px' } },
          '导出会把全部记忆打包成一个 JSON 文件。导入会把你选的 .jsonl 文件追加到指定 scope。'))
        migChildren.push(h('div', { key: 'mig-actions', style: { display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center' } },
          h('button', { key: 'export', style: btnStyle('primary'), disabled: Boolean(busy), onClick: doExport }, busy === 'export' ? '导出中…' : '导出全部记忆'),
          h('label', { style: { fontSize: 13, opacity: 0.8 } }, '导入到: ',
            h('select', {
              value: importScope, onChange: e => setImportScope(e.target.value), style: { marginLeft: 6, padding: '4px 8px' }
            },
              h('option', { value: 'workspace' }, 'workspace（默认）'),
              h('option', { value: 'yaoguang' }, 'yaoguang'),
              h('option', { value: 'linlang' }, 'linlang'),
            )),
          h('button', { key: 'import', style: btnStyle(), disabled: Boolean(busy), onClick: chooseFile }, busy === 'import' ? '导入中…' : '选择记忆文件导入'),
          h('input', {
            key: 'file-input',
            ref: fileRef,
            type: 'file',
            accept: '.jsonl,.json,.txt',
            style: { display: 'none' },
            onChange: (e) => { const f = e.target.files && e.target.files[0]; if (f) doImport(f) },
          })))
      }
      if (mig) {
        migChildren.push(h('p', { key: 'mig-log', style: { marginTop: 8, fontSize: 12, opacity: 0.8 } },
          '上次 ' + mig.lastOp + '：' + new Date(mig.lastAt).toLocaleString() + ' ' + (mig.ok ? '✅' : '❌')))
      }
      children.push(h('div', { key: 'migration', style: box }, ...migChildren))

      if (msg) {
        children.push(h('p', { key: 'msg', style: { marginTop: 10, fontSize: 13, opacity: 0.8 } }, msg))
      }

      const issueChildren = []
      issueChildren.push(h('a', { key: 'issue-link', href: 'https://github.com/dsh-vector-memory/issues', target: '_blank', rel: 'noopener', style: { ...btnStyle(), textDecoration: 'none', color: 'inherit' } }, '在 GitHub 提交 Issue'))
      children.push(h('div', { key: 'issue', style: { ...box, display: 'inline-block' } }, ...issueChildren))

      children.push(h('p', { key: 'footer', style: { opacity: 0.55, fontSize: 12, marginTop: 4 } },
        '数据都在配置的数据目录里，每个 scope 一份 JSONL 文件。'))

      return h('div', null, ...children)
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const slots = (typeof ctx.get === 'function' ? ctx.get('slots') : undefined) || ctx.slots
        if (!slots) return
        slots.inject('settings.section', () => slots.register(
          { name: 'settings.section', id: 'vector-memory', order: 43, label: '向量记忆' },
          () => h(Panel),
        ))
      },
    }
  },
})
