import { defineConfig } from 'vite';
export default defineConfig({server:{host:'127.0.0.1',allowedHosts:true,proxy:{'/api':`http://127.0.0.1:${process.env.PORT??3002}`}}});
