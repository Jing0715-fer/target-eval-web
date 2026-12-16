#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * 把 standalone 运行时需要的静态资源复制进 .next/standalone/。
 *
 * 背景：Next 的 standalone 产物只包含服务端代码，静态资源目录 .next/static
 * 不会被打进 .next/standalone —— Next 官方文档要求部署时手工复制
 * （"Copying public and .next/static"）。原来的构建脚本用 `cp -r` 做这一步，
 * 迁到 Windows 后 `cp -r` 不可用，这一步被漏掉了：
 * standalone 服务能起来、页面 HTML 也能返回，但 /_next/static/** 全部 404，
 * 页面既没有样式也没有脚本（dashboard 的实时预览是一片空白）。
 *
 * 这里用 Node 自带的 fs 做一个跨平台、幂等的等价实现：
 * 重复执行只会覆盖同名文件，不会把目录重复嵌套进去。
 */
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const standaloneDir = path.join(root, '.next', 'standalone')

/** 递归复制目录（等价于 `cp -r src dest`：同名覆盖、不同名保留）。 */
function copyDir(src, dest) {
  if (!fs.existsSync(src)) {
    console.warn(`copy-standalone-assets: 跳过（源不存在）${path.relative(root, src)}`)
    return false
  }
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name)
    const to = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      copyDir(from, to)
    } else {
      fs.copyFileSync(from, to)
    }
  }
  console.log(`copy-standalone-assets: ${path.relative(root, src)} -> ${path.relative(root, dest)}`)
  return true
}

if (!fs.existsSync(standaloneDir)) {
  console.error('copy-standalone-assets: .next/standalone 不存在，跳过（请先执行 next build）')
  process.exit(0)
}

// 1. 静态资源（CSS / JS / 字体 / 图片）—— Next 不会自动复制进 standalone
copyDir(path.join(root, '.next', 'static'), path.join(standaloneDir, '.next', 'static'))
// 2. public —— Next 16 已经会自动复制，这里再补一次，与原构建脚本保持一致
copyDir(path.join(root, 'public'), path.join(standaloneDir, 'public'))

console.log('copy-standalone-assets: done')