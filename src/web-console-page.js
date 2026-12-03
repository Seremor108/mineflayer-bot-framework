'use strict'

const WEB_CONSOLE_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Mineflayer Web Console</title>
  <style>
    :root {
      color-scheme: dark;
      --background: #0d1117;
      --panel: #161b22;
      --border: #30363d;
      --muted: #8b949e;
      --text: #e6edf3;
      --accent: #58a6ff;
      --success: #3fb950;
      --warning: #d29922;
      --error: #f85149;
    }

    * { box-sizing: border-box; }

    body {
      min-height: 100vh;
      margin: 0;
      background: var(--background);
      color: var(--text);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }

    main {
      width: min(1100px, calc(100% - 32px));
      margin: 0 auto;
      padding: 28px 0;
    }

    header, .auth, .composer {
      display: flex;
      gap: 12px;
      align-items: center;
    }

    header { justify-content: space-between; }
    h1 { margin: 0; font: 600 20px/1.4 system-ui, sans-serif; }

    .status {
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 5px 10px;
      color: var(--muted);
      font: 500 12px/1.2 system-ui, sans-serif;
    }

    .status.connected { border-color: var(--success); color: var(--success); }
    .status.error { border-color: var(--error); color: var(--error); }

    .auth {
      margin: 20px 0 12px;
    }

    input, textarea, button {
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--panel);
      color: var(--text);
      font: inherit;
    }

    input {
      min-width: 0;
      flex: 1;
      padding: 10px 12px;
    }

    button {
      cursor: pointer;
      padding: 9px 14px;
    }

    button:hover { border-color: var(--accent); }
    button:disabled { cursor: wait; opacity: .55; }

    #output {
      height: min(58vh, 620px);
      min-height: 320px;
      overflow: auto;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: #010409;
      padding: 12px;
    }

    .entry {
      display: grid;
      grid-template-columns: 24px minmax(0, 1fr);
      gap: 8px;
      padding: 5px 2px;
      border-bottom: 1px solid rgba(48, 54, 61, .45);
    }

    .entry:last-child { border-bottom: 0; }
    .marker { color: var(--muted); user-select: none; }
    .command .marker, .command pre { color: var(--accent); }
    .warn .marker, .warn pre { color: var(--warning); }
    .error .marker, .error pre { color: var(--error); }
    .info .marker { color: var(--success); }

    pre {
      margin: 0;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      font: inherit;
      line-height: 1.5;
    }

    .composer {
      align-items: stretch;
      margin-top: 12px;
    }

    textarea {
      width: 100%;
      min-height: 98px;
      resize: vertical;
      padding: 12px;
      line-height: 1.5;
    }

    .actions {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    #run {
      min-width: 86px;
      flex: 1;
      border-color: #1f6feb;
      background: #1f6feb;
      font-weight: 700;
    }

    .hints {
      margin: 10px 2px 0;
      color: var(--muted);
      font: 13px/1.5 system-ui, sans-serif;
    }

    .cheatsheet summary { cursor: pointer; color: var(--text); }
    .cheatsheet ul { padding-left: 20px; }
    .cheatsheet code { overflow-wrap: anywhere; }

    code { color: #c9d1d9; }

    @media (max-width: 650px) {
      main { width: min(100% - 20px, 1100px); padding: 16px 0; }
      .auth, .composer { align-items: stretch; flex-direction: column; }
      .actions { flex-direction: row; }
      #run { min-height: 42px; }
      #output { height: 50vh; }
    }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>Mineflayer Web Console</h1>
      <span id="status" class="status">Token required</span>
    </header>

    <div class="auth">
      <input id="token" type="password" autocomplete="off" spellcheck="false" placeholder="Console token">
      <button id="connect" type="button">Connect</button>
    </div>

    <section id="output" aria-live="polite" aria-label="Console output"></section>

    <div class="composer">
      <textarea id="code" autofocus spellcheck="false" aria-label="JavaScript command" placeholder="bot.username"></textarea>
      <div class="actions">
        <button id="run" type="button">Run</button>
        <button id="clear" type="button">Clear</button>
      </div>
    </div>

    <p class="hints">
      <strong>Ctrl/⌘ + Enter</strong> runs JavaScript.
    </p>

    <details class="cheatsheet hints">
      <summary>Mineflayer command cheat sheet</summary>
      <p>Run these JavaScript expressions in the console:</p>
      <ul>
        <li><code>bot.username</code> or <code>bot.entity?.position</code> · bot name or coordinates</li>
        <li><code>bot.inventory.items().map(item =&gt; [item.name, item.count])</code> · inventory and quantities</li>
        <li><code>framework.listServices()</code> or <code>services.tasks.list()</code> · available services or task queue</li>
        <li><code>await bot.lookAt(bot.entity.position.offset(1, 0, 0))</code> · turn to face a point after spawning</li>
        <li><code>bot.chat('Hello')</code> · send chat as the bot</li>
      </ul>
      <p>Framework commands are different. In Minecraft, whisper from an authorised player account:
        <code>/msg BarebonesBot help</code>, <code>/msg BarebonesBot pos</code> or
        <code>/msg BarebonesBot follow off</code>. Replace <code>BarebonesBot</code> with the bot name.
        If your configuration requires a prefix, include it before the command.</p>
    </details>
  </main>

  <script>
    'use strict'

    const tokenInput = document.querySelector('#token')
    const connectButton = document.querySelector('#connect')
    const status = document.querySelector('#status')
    const output = document.querySelector('#output')
    const code = document.querySelector('#code')
    const runButton = document.querySelector('#run')
    const clearButton = document.querySelector('#clear')
    const commandHistory = []
    let historyIndex = 0

    let fragmentToken = ''
    if (location.hash) {
      const fragment = location.hash.slice(1)
      window.history.replaceState(null, '', location.pathname + location.search)
      try {
        fragmentToken = decodeURIComponent(fragment)
      } catch {
        // A malformed link should not prevent manually entering a token.
      }
    }
    tokenInput.value = fragmentToken || sessionStorage.getItem('mineflayer-console-token') || ''

    function currentToken () {
      return tokenInput.value.trim()
    }

    function setStatus (text, kind) {
      status.textContent = text
      status.className = 'status' + (kind ? ' ' + kind : '')
    }

    function appendEntry (text, kind = 'result', marker = '‹') {
      const row = document.createElement('div')
      row.className = 'entry ' + kind
      const markerNode = document.createElement('span')
      markerNode.className = 'marker'
      markerNode.textContent = marker
      const content = document.createElement('pre')
      content.textContent = text
      row.append(markerNode, content)
      output.append(row)
      output.scrollTop = output.scrollHeight
    }

    async function api (path, options = {}) {
      const token = currentToken()
      if (!token) throw new Error('Enter the console token first.')

      const response = await fetch(path, {
        ...options,
        headers: {
          'authorization': 'Bearer ' + token,
          'content-type': 'application/json',
          ...(options.headers || {})
        }
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Request failed with status ' + response.status + '.')
      return body
    }

    async function connect () {
      if (connectButton.disabled) return
      connectButton.disabled = true
      tokenInput.disabled = true
      setStatus('Connecting…')
      try {
        const context = await api('/api/context')
        sessionStorage.setItem('mineflayer-console-token', currentToken())
        setStatus('Connected · ' + (context.bot || 'bot'), 'connected')
        appendEntry('Bindings: ' + context.bindings.join(', ') + '\\nServices: ' + context.services.map(item => item.name).join(', '), 'info', 'i')
        code.focus()
      } catch (error) {
        setStatus('Connection failed', 'error')
        appendEntry(error.message, 'error', '!')
      } finally {
        connectButton.disabled = false
        tokenInput.disabled = false
      }
    }

    async function run () {
      const source = code.value.trim()
      if (!source || runButton.disabled) return

      commandHistory.push(source)
      historyIndex = commandHistory.length
      appendEntry(source, 'command', '›')
      runButton.disabled = true

      try {
        const response = await api('/api/evaluate', {
          method: 'POST',
          body: JSON.stringify({ code: source })
        })
        for (const log of response.logs) {
          appendEntry(log.text, log.level === 'error' ? 'error' : log.level === 'warn' ? 'warn' : 'result', '·')
        }
        if (response.ok) {
          appendEntry(response.result)
        } else {
          appendEntry(response.error, 'error', '!')
        }
        setStatus('Connected', 'connected')
      } catch (error) {
        appendEntry(error.message, 'error', '!')
        setStatus('Request failed', 'error')
      } finally {
        runButton.disabled = false
        code.focus()
      }
    }

    connectButton.addEventListener('click', connect)
    runButton.addEventListener('click', run)
    clearButton.addEventListener('click', () => { output.textContent = '' })
    tokenInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') connect()
    })
    code.addEventListener('keydown', event => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault()
        run()
      } else if (event.key === 'ArrowUp' && !code.value.includes('\\n') && code.selectionStart === 0 && historyIndex > 0) {
        event.preventDefault()
        historyIndex -= 1
        code.value = commandHistory[historyIndex]
        code.setSelectionRange(code.value.length, code.value.length)
      } else if (event.key === 'ArrowDown' && !code.value.includes('\\n') && historyIndex < commandHistory.length) {
        event.preventDefault()
        historyIndex += 1
        code.value = commandHistory[historyIndex] || ''
      }
    })

    if (tokenInput.value) connect()
  </script>
</body>
</html>
`

module.exports = { WEB_CONSOLE_PAGE }
