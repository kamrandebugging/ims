const { exec } = require('node:child_process');

module.exports = function handler(req, res) {
  exec('ping ' + req.query.host);
  eval(req.query.code);
  res.send('<h1>' + req.query.name + '</h1>');
};
