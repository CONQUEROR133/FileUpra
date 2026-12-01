module.exports = {
  apps: [{
    name: 'fileupra',
    cwd: __dirname,
    script: './server/index.js',
    node_args: '--env-file-if-exists=.env',
    autorestart: true,
    restart_delay: 2000,
    instances: 1,
  }],
}
