// ssh2-streams uses the pre-Node 22 util.isDate API.
const util = require('node:util')
module.exports = { ...util, isDate: util.types.isDate }
