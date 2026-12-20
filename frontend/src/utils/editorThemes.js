// utils/editorThemes.js
// One theme picker drives BOTH the Monaco code editor and the xterm terminal,
// so switching "editor colour" also changes the terminal to match.

export const THEMES = {
  'mp-dark': {
    label: '⚡ MERNPilot Dark',
    monacoBase: 'vs-dark',
    monacoRules: [],
    monacoColors: {
      'editor.background': '#0d1117',
      'editor.foreground': '#e6edf3',
      'editorLineNumber.foreground': '#4b5563',
      'editor.selectionBackground': '#7c6bff33',
      'editorCursor.foreground': '#7c6bff',
    },
    xterm: {
      background: '#0d1117', foreground: '#e6edf3', cursor: '#7c6bff',
      black: '#0d1117', red: '#f43f5e', green: '#10b981', yellow: '#f59e0b',
      blue: '#7c6bff', magenta: '#a78bfa', cyan: '#22d3ee', white: '#e6edf3',
      brightBlack: '#4b5563', brightRed: '#fb7185', brightGreen: '#34d399',
      brightYellow: '#fbbf24', brightBlue: '#9d8fff', brightMagenta: '#c4b5fd',
      brightCyan: '#67e8f9', brightWhite: '#ffffff',
    },
  },
  'monokai': {
    label: '🎨 Monokai',
    monacoBase: 'vs-dark',
    monacoRules: [
      { token: 'comment', foreground: '75715e' },
      { token: 'string', foreground: 'e6db74' },
      { token: 'keyword', foreground: 'f92672' },
      { token: 'number', foreground: 'ae81ff' },
    ],
    monacoColors: {
      'editor.background': '#272822',
      'editor.foreground': '#f8f8f2',
      'editorLineNumber.foreground': '#75715e',
      'editor.selectionBackground': '#49483e',
      'editorCursor.foreground': '#f8f8f0',
    },
    xterm: {
      background: '#272822', foreground: '#f8f8f2', cursor: '#f8f8f0',
      black: '#272822', red: '#f92672', green: '#a6e22e', yellow: '#e6db74',
      blue: '#66d9ef', magenta: '#ae81ff', cyan: '#a1efe4', white: '#f8f8f2',
      brightBlack: '#75715e', brightRed: '#f92672', brightGreen: '#a6e22e',
      brightYellow: '#e6db74', brightBlue: '#66d9ef', brightMagenta: '#ae81ff',
      brightCyan: '#a1efe4', brightWhite: '#f9f8f5',
    },
  },
  'dracula': {
    label: '🧛 Dracula',
    monacoBase: 'vs-dark',
    monacoRules: [
      { token: 'comment', foreground: '6272a4' },
      { token: 'string', foreground: 'f1fa8c' },
      { token: 'keyword', foreground: 'ff79c6' },
      { token: 'number', foreground: 'bd93f9' },
    ],
    monacoColors: {
      'editor.background': '#282a36',
      'editor.foreground': '#f8f8f2',
      'editorLineNumber.foreground': '#6272a4',
      'editor.selectionBackground': '#44475a',
      'editorCursor.foreground': '#f8f8f0',
    },
    xterm: {
      background: '#282a36', foreground: '#f8f8f2', cursor: '#f8f8f0',
      black: '#21222c', red: '#ff5555', green: '#50fa7b', yellow: '#f1fa8c',
      blue: '#bd93f9', magenta: '#ff79c6', cyan: '#8be9fd', white: '#f8f8f2',
      brightBlack: '#6272a4', brightRed: '#ff6e6e', brightGreen: '#69ff94',
      brightYellow: '#ffffa5', brightBlue: '#d6acff', brightMagenta: '#ff92df',
      brightCyan: '#a4ffff', brightWhite: '#ffffff',
    },
  },
  'light': {
    label: '☀️ Light',
    monacoBase: 'vs',
    monacoRules: [],
    monacoColors: {
      'editor.background': '#ffffff',
      'editor.foreground': '#1f2328',
    },
    xterm: {
      background: '#ffffff', foreground: '#1f2328', cursor: '#7c6bff',
      black: '#1f2328', red: '#cf222e', green: '#116329', yellow: '#4d2d00',
      blue: '#0969da', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781',
      brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#1a7f37',
      brightYellow: '#633c01', brightBlue: '#218bff', brightMagenta: '#a475f9',
      brightCyan: '#3192aa', brightWhite: '#8c959f',
    },
  },
  'high-contrast': {
    label: '◐ High Contrast',
    monacoBase: 'hc-black',
    monacoRules: [],
    monacoColors: {},
    xterm: {
      background: '#000000', foreground: '#ffffff', cursor: '#ffff00',
      black: '#000000', red: '#ff0000', green: '#00ff00', yellow: '#ffff00',
      blue: '#3b8eea', magenta: '#ff00ff', cyan: '#00ffff', white: '#ffffff',
      brightBlack: '#666666', brightRed: '#ff5555', brightGreen: '#55ff55',
      brightYellow: '#ffff55', brightBlue: '#5599ff', brightMagenta: '#ff55ff',
      brightCyan: '#55ffff', brightWhite: '#ffffff',
    },
  },
}

export const THEME_STORAGE_KEY = 'mp_editor_theme'

export const getStoredThemeId = () => {
  const id = localStorage.getItem(THEME_STORAGE_KEY)
  return THEMES[id] ? id : 'mp-dark'
}

export const setStoredThemeId = (id) => {
  if (THEMES[id]) localStorage.setItem(THEME_STORAGE_KEY, id)
}

// Registers every custom theme with the Monaco instance. Call once per <Editor onMount>.
export const registerMonacoThemes = (monaco) => {
  Object.entries(THEMES).forEach(([id, t]) => {
    monaco.editor.defineTheme(`mp-${id}`, {
      base: t.monacoBase,
      inherit: true,
      rules: t.monacoRules,
      colors: t.monacoColors,
    })
  })
}

export const monacoThemeName = (id) => `mp-${THEMES[id] ? id : 'mp-dark'}`
