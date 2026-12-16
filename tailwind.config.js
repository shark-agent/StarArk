export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F6F7F9',
        brand: {
          DEFAULT: '#4268E8',
          hover: '#3557D0',
          tint: '#EEF2FF',
        },
        code: {
          DEFAULT: '#181C24',
          surface: '#1E222B',
        },
      },
      fontFamily: {
        sans: ['Inter', 'PingFang SC', 'Microsoft YaHei', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
}

