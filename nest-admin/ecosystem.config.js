const { cpus } = require('node:os')

const cpuLen = cpus().length

module.exports = {
  apps: [
    {
      name: 'nest-admin',
      script: './dist/main.js',
      autorestart: true,
      exec_mode: 'cluster',
      watch: false,
      instances: cpuLen,
      max_memory_restart: '1G',
      args: '',
      env: {
        NODE_ENV: 'production',
        // DM(达梦) 驱动握手使用 DES/RC4 等经典算法，需开启 OpenSSL legacy provider（Node 17+ 默认不含）
        NODE_OPTIONS: '--openssl-legacy-provider',
        PORT: process.env.APP_PORT,
      },
    },
  ],
}
