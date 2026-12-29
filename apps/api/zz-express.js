const express = require('express');
const { exec } = require('node:child_process');

const app = express();
app.get('/ping', (req, res) => {
  exec('ping ' + req.query.host);
  res.send('<h1>' + req.query.name + '</h1>');
});
module.exports = app;
