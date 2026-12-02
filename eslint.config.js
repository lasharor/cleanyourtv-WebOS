// Lint rules (node tools/lint.js). The service runs on Node 8 (webOS 5 and 6), the pages on Chromium 68: the rules catch mistakes a
// test may not reach, such as a name that is used but never defined.
const globals = require('globals');

const mistakes = {
  'no-undef': 'error',
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }],
  'no-dupe-keys': 'error',
  'no-unreachable': 'error',
  'no-redeclare': 'error',
  'no-self-assign': 'error',
  'no-constant-condition': ['error', { checkLoops: false }],
};

// What Node 8.12 (webOS 5 and 6) lacks, which AGENTS.md rule 3 forbids in anything that runs under Node. ?? and ?. are syntax errors at
// ecmaVersion 2018 (below). The replacements are in helper/netcompat.js, which is the one file allowed to name them.
const node8Say = ' is not in Node 8.12 (webOS 5 and 6); see AGENTS.md rule 3 and helper/netcompat.js';
const node8 = {
  'no-restricted-globals': ['error', { name: 'URL', message: 'The global URL' + node8Say + ': const { URL } = require("./netcompat")' }],
  'no-restricted-properties': [
    'error',
    { object: 'fs', property: 'rmSync', message: 'fs.rmSync' + node8Say },
    { object: 'fs', property: 'cpSync', message: 'fs.cpSync' + node8Say },
    { object: 'fs', property: 'promises', message: 'fs.promises' + node8Say },
    { object: 'crypto', property: 'randomInt', message: 'crypto.randomInt' + node8Say + ': netcompat.randomInt' },
  ],
  'no-restricted-syntax': [
    'error',
    {
      selector:
        'VariableDeclarator[init.callee.name="require"][init.arguments.0.value="fs"] > ObjectPattern > Property[key.name=/^(rmSync|cpSync|promises)$/]',
      message: 'That fs function' + node8Say,
    },
    { selector: 'CallExpression[callee.name="require"][arguments.0.value="fs/promises"]', message: 'fs/promises' + node8Say },
    {
      selector: 'CallExpression[callee.property.name=/^mkdir(Sync)?$/] > ObjectExpression > Property[key.name="recursive"]',
      message: 'mkdir({recursive})' + node8Say + ': netcompat.mkdirp',
    },
    {
      selector:
        'CallExpression[callee.object.name=/^(cp|child_process|childProcess)$/][callee.property.name=/^(exec|execFile|spawn|fork)$/] > ObjectExpression > Property[key.name="timeout"]',
      message: 'The timeout option of an asynchronous child process (a uv_close assertion on Node 8): use diag.execFile or exec.execFile',
    },
    {
      selector:
        'CallExpression[callee.object.name=/^https?$/][callee.property.name=/^(get|request)$/][arguments.0.type!="ObjectExpression"][arguments.1.type="ObjectExpression"]',
      message: 'http(s).get(url, options)' + node8Say + ': netcompat.get',
    },
  ],
};

module.exports = [
  {
    // everything that runs under Node: the service, the bundled and catalog add-ons' services, the scripts and the tools. ES2018 is what
    // Node 8 parses, so ?? and ?. are syntax errors here. (The pages' own scripts, in src/, are linted as built pages below.)
    files: ['helper/**/*.js', 'addons/catalog/*/*.js', 'addons/template/**/*.js', 'scripts/jtool.js', 'tools/**/*.js'],
    ignores: ['tools/vendor/**', 'helper/addons-bundled/*/src/**', 'addons/catalog/*/src/**', 'addons/template/catalog/*/*.html'],
    languageOptions: { ecmaVersion: 2018, sourceType: 'commonjs', globals: Object.assign({}, globals.node) },
    rules: Object.assign({}, mistakes, node8),
  },
  {
    // the one file that names what Node 8 lacks: it provides it
    files: ['helper/netcompat.js'],
    rules: { 'no-restricted-globals': 'off', 'no-restricted-properties': 'off', 'no-restricted-syntax': 'off' },
  },
  {
    // the scripts of the built pages, given to ESLint by tools/lint.js
    files: ['**/*.page.js'],
    languageOptions: {
      ecmaVersion: 5,
      sourceType: 'script',
      // what Chromium 68 has beyond ES5 (Promise, Intl) and what webOS adds
      globals: Object.assign({}, globals.browser, {
        Promise: 'readonly',
        Intl: 'readonly',
        webOS: 'readonly',
        webOSSystem: 'readonly',
        PalmSystem: 'readonly',
        PalmServiceBridge: 'readonly',
        qrcode: 'readonly',
      }),
    },
    // a page's functions are called from its markup and from each other across the files it is built from
    rules: Object.assign({}, mistakes, { 'no-unused-vars': 'off' }),
  },
];
