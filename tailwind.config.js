/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'rgb(var(--tp-canvas) / <alpha-value>)',
        toolbar: 'rgb(var(--tp-toolbar) / <alpha-value>)',
        paper: 'rgb(var(--tp-paper) / <alpha-value>)',
        ink: 'rgb(var(--tp-ink) / <alpha-value>)',
        'ink-2': 'rgb(var(--tp-ink-2) / <alpha-value>)',
        line: 'rgb(var(--tp-line) / <alpha-value>)',
        brand: {
          DEFAULT: 'rgb(var(--tp-brand) / <alpha-value>)',
          hover: 'rgb(var(--tp-brand-hover) / <alpha-value>)',
          soft: 'rgb(var(--tp-brand-soft) / <alpha-value>)',
          contrast: 'rgb(var(--tp-brand-contrast) / <alpha-value>)'
        },
        danger: 'rgb(var(--tp-danger) / <alpha-value>)',
        warn: 'rgb(var(--tp-warn) / <alpha-value>)'
      },
      borderRadius: {
        sm: '4px',
        DEFAULT: '6px',
        md: '6px',
        lg: '8px',
        xl: '10px'
      },
      fontFamily: {
        sans: [
          '"Segoe UI Variable Text"',
          '"Segoe UI"',
          '"Microsoft YaHei UI"',
          '"Microsoft YaHei"',
          '-apple-system',
          '"PingFang SC"',
          'system-ui',
          'sans-serif'
        ],
        mono: ['"Cascadia Mono"', 'Consolas', '"SF Mono"', 'Menlo', 'monospace']
      },
      fontSize: {
        xs: ['12px', { lineHeight: '16px' }],
        sm: ['13px', { lineHeight: '18px' }],
        base: ['14px', { lineHeight: '20px' }],
        lg: ['16px', { lineHeight: '24px' }],
        xl: ['20px', { lineHeight: '28px' }]
      },
      boxShadow: {
        paper: '0 1px 2px rgb(32 38 35 / 0.06), 0 8px 24px rgb(32 38 35 / 0.08)',
        pop: '0 2px 6px rgb(32 38 35 / 0.08), 0 12px 32px rgb(32 38 35 / 0.14)',
        focus: '0 0 0 2px rgb(var(--tp-brand) / 0.35)'
      },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } }
      },
      animation: {
        'fade-in': 'fade-in 160ms ease-out'
      }
    }
  },
  plugins: [require('tailwindcss-animate')]
}
