import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.cubelv.techanalysis',
  appName: '技術分析',
  webDir: 'dist',
  plugins: {
    // FinMind、證交所、櫃買與 Yahoo 的行為請求由原生層發出，避開瀏覽器的跨來源限制。
    CapacitorHttp: {
      enabled: true,
    },
  },
  android: {
    backgroundColor: '#0b0b0c',
  },
  ios: {
    backgroundColor: '#0b0b0c',
  },
};

export default config;
