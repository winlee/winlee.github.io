'use strict';

// 让 Mermaid 源码绕过 Markdown 解析，避免缩进/空行被改写成代码块。
hexo.extend.tag.register('mermaid', function (args, content) {
  const code = content
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^\s+/, ''))
    .join('\n')
    .trim();

  return `<div class="mermaid">\n${code}\n</div>`;
}, { ends: true });
