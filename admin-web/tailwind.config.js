/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eff8ff', 100: '#dbeefe', 500: '#2b8cf0', 600: '#1f6fd0', 700: '#1a5aad',
        },
      },
    },
  },
  plugins: [],
};
