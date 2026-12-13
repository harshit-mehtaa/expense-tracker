import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: ['class'],
  content: [
    './pages/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './app/**/*.{ts,tsx}',
    './src/**/*.{ts,tsx}',
  ],
  prefix: '',
  theme: {
    container: {
      center: true,
      padding: '2rem',
      screens: {
        '2xl': '1400px',
      },
    },
    extend: {
      fontFamily: {
        sans: ['"Instrument Sans"', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['"Bricolage Grotesque"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      colors: {
        border: 'hsl(var(--border) / <alpha-value>)',
        input: 'hsl(var(--input) / <alpha-value>)',
        ring: 'hsl(var(--ring) / <alpha-value>)',
        background: 'hsl(var(--background) / <alpha-value>)',
        foreground: 'hsl(var(--foreground) / <alpha-value>)',
        primary: {
          DEFAULT: 'hsl(var(--primary) / <alpha-value>)',
          hover: 'hsl(var(--primary-hover) / <alpha-value>)',
          text: 'hsl(var(--primary-text) / <alpha-value>)',
          foreground: 'hsl(var(--primary-foreground) / <alpha-value>)',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary) / <alpha-value>)',
          foreground: 'hsl(var(--secondary-foreground) / <alpha-value>)',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive) / <alpha-value>)',
          foreground: 'hsl(var(--destructive-foreground) / <alpha-value>)',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted) / <alpha-value>)',
          foreground: 'hsl(var(--muted-foreground) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent) / <alpha-value>)',
          foreground: 'hsl(var(--accent-foreground) / <alpha-value>)',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover) / <alpha-value>)',
          foreground: 'hsl(var(--popover-foreground) / <alpha-value>)',
        },
        card: {
          DEFAULT: 'hsl(var(--card) / <alpha-value>)',
          foreground: 'hsl(var(--card-foreground) / <alpha-value>)',
        },
        success: {
          DEFAULT: 'hsl(var(--success) / <alpha-value>)',
          ink: 'hsl(var(--success-ink) / <alpha-value>)',
        },
        danger: {
          DEFAULT: 'hsl(var(--danger) / <alpha-value>)',
          ink: 'hsl(var(--danger-ink) / <alpha-value>)',
        },
        warning: {
          DEFAULT: 'hsl(var(--warning) / <alpha-value>)',
          ink: 'hsl(var(--warning-ink) / <alpha-value>)',
        },
        caution: {
          DEFAULT: 'hsl(var(--caution) / <alpha-value>)',
          ink: 'hsl(var(--caution-ink) / <alpha-value>)',
        },
        info: {
          DEFAULT: 'hsl(var(--info) / <alpha-value>)',
          ink: 'hsl(var(--info-ink) / <alpha-value>)',
        },
        violet: {
          DEFAULT: 'hsl(var(--violet) / <alpha-value>)',
          ink: 'hsl(var(--violet-ink) / <alpha-value>)',
        },
        pink: {
          DEFAULT: 'hsl(var(--pink) / <alpha-value>)',
          ink: 'hsl(var(--pink-ink) / <alpha-value>)',
        },
        cyan: {
          DEFAULT: 'hsl(var(--cyan) / <alpha-value>)',
          ink: 'hsl(var(--cyan-ink) / <alpha-value>)',
        },
        'chart-1': 'hsl(var(--chart-1) / <alpha-value>)',
        'chart-2': 'hsl(var(--chart-2) / <alpha-value>)',
        'chart-3': 'hsl(var(--chart-3) / <alpha-value>)',
        'chart-4': 'hsl(var(--chart-4) / <alpha-value>)',
        'chart-5': 'hsl(var(--chart-5) / <alpha-value>)',
        'chart-6': 'hsl(var(--chart-6) / <alpha-value>)',
        'chart-7': 'hsl(var(--chart-7) / <alpha-value>)',
        'chart-8': 'hsl(var(--chart-8) / <alpha-value>)',
        'chart-9': 'hsl(var(--chart-9) / <alpha-value>)',
        'chart-10': 'hsl(var(--chart-10) / <alpha-value>)',
        'chart-11': 'hsl(var(--chart-11) / <alpha-value>)',
        'chart-12': 'hsl(var(--chart-12) / <alpha-value>)',
        faint: 'hsl(var(--faint) / <alpha-value>)',
        subtle: 'hsl(var(--subtle-foreground) / <alpha-value>)',
        track: 'hsl(var(--track) / <alpha-value>)',
        'border-strong': 'hsl(var(--border-strong) / <alpha-value>)',
        overlay: 'hsl(var(--overlay) / <alpha-value>)',
        slate: {
          DEFAULT: 'hsl(var(--slate) / <alpha-value>)',
          ink: 'hsl(var(--slate-ink) / <alpha-value>)',
        },
        saffron: '#FF9933',
        'india-green': '#138808',
        'india-navy': '#000080',
      },
      boxShadow: {
        // The mock's cards are flat (border only); keep the names so call sites still work.
        card: 'none',
        'card-hover': '0 12px 32px -8px hsl(222 45% 10% / 0.18), 0 2px 6px -2px hsl(222 45% 10% / 0.08)',
        'violet-glow': '0 0 0 3px hsl(var(--primary) / 0.15)',
        'violet-md': '0 4px 14px 0 hsl(var(--primary) / 0.25)',
        pop: '0 16px 40px -16px hsl(var(--overlay) / 0.28), 0 2px 6px -2px hsl(var(--overlay) / 0.08)',
        dialog: '0 32px 80px -24px hsl(var(--overlay) / 0.45)',
        popover: '0 12px 32px -8px hsl(222 45% 10% / 0.18), 0 2px 6px -2px hsl(222 45% 10% / 0.08)',
      },
      keyframes: {
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'fade-out': {
          from: { opacity: '1' },
          to: { opacity: '0' },
        },
        'slide-up-fade': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        pop: {
          from: { opacity: '0', transform: 'translateY(6px) scale(0.985)' },
          to: { opacity: '1', transform: 'none' },
        },
        slide: {
          from: { opacity: '0', transform: 'translateX(24px)' },
          to: { opacity: '1', transform: 'none' },
        },
        'scale-in': {
          from: { opacity: '0', transform: 'scale(0.96)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
        'fade-in': 'fade-in 0.2s ease-out',
        'fade-out': 'fade-out 0.15s ease-in',
        'slide-up-fade': 'slide-up-fade 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
        pop: 'pop 0.18s cubic-bezier(0.2, 0.8, 0.2, 1) both',
        slide: 'slide 0.2s cubic-bezier(0.2, 0.8, 0.2, 1) both',
        fade: 'fade-in 0.16s ease-out both',
        'scale-in': 'scale-in 0.15s cubic-bezier(0.16, 1, 0.3, 1)',
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
};

export default config;
