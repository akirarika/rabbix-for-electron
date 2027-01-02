'use strict';

// node-addon-require-builtin 的原生 addon 按运行时指纹匹配 Electron 版本（内置列表最高到 45.0.0-alpha.6），
// Electron 46（Node 26 / V8 16）的指纹不在列表内，调用 requireBuiltin 会直接报 unsupported Electron runtime fingerprint。
// DSH 宿主以 ELECTRON_RUN_AS_NODE=1 运行 Electron 自身并带 --expose-internals 启动，
// 这些 Node 内部模块可以直接 require 加载；打包时用本文件替换 node_modules/node-addon-require-builtin/lib/index.js。
//
// 兼容性约束：
// - DSH 只使用 requireBuiltin / isAllowedInternalId / getBindingInfo 三个导出；
// - dsh-app-boot 的 internalModules() 请求 esm/loader、cjs/loader、helpers、esm/utils、esm/resolve；
// - dsh-hmr 的 loadNodeInternals() 额外请求 internal/bootstrap/realm，且只使用它的 internalBinding('modules')，
//   而 internal/bootstrap/realm 在 Node 26 中不对外开放 require，这里用 internal/test/binding 的 internalBinding 提供。
// DSH 升级后若请求新的内部模块或 realm 的其他导出，必须重新核对本文件。

function loadTestBinding() {
  // internal/test/binding 加载时会发出一条“仅供内部测试”的警告，这里只屏蔽这一条，
  // 避免污染宿主 worker 的 stderr（主进程会把 stderr 尾部当作启动失败诊断信息展示）。
  const emitWarning = process.emitWarning;
  process.emitWarning = function (warning, ...args) {
    const text = typeof warning === 'string' ? warning : warning === null || warning === undefined ? '' : warning.message;
    if (typeof text === 'string' && text.startsWith('internal/test/binding:')) return;
    return emitWarning.call(process, warning, ...args);
  };
  try {
    return require('internal/test/binding');
  } finally {
    process.emitWarning = emitWarning;
  }
}

function requireBuiltin(moduleId) {
  // 宿主与需要内部模块的 Worker 必须带 --expose-internals 启动；缺少时显式报错，
  // 避免 dsh-app-boot 的 internalModules 抛出不带线索的 MODULE_NOT_FOUND。
  if (!process.execArgv.includes('--expose-internals')) {
    throw new Error('node-addon-require-builtin JS shim requires --expose-internals in execArgv');
  }
  if (moduleId === 'internal/bootstrap/realm') {
    const testBinding = loadTestBinding();
    return {
      internalBinding(name) {
        return testBinding.internalBinding(name);
      },
    };
  }
  return require(moduleId);
}

function isAllowedInternalId(moduleId) {
  return typeof moduleId === 'string' && moduleId.startsWith('internal/');
}

function getBindingInfo() {
  return {
    runtime: 'electron-run-as-node-js-shim',
    node: process.versions.node,
    electron: process.versions.electron === undefined ? null : process.versions.electron,
  };
}

exports.requireBuiltin = requireBuiltin;
exports.isAllowedInternalId = isAllowedInternalId;
exports.getBindingInfo = getBindingInfo;
exports.default = { requireBuiltin, isAllowedInternalId, getBindingInfo };
