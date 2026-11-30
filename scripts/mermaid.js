'use strict';

// 1. 将 Markdown 原生 ```mermaid 代码块自动拦截并转为 {% mermaid %} 标签，防止被 highlight 解析破坏
hexo.extend.filter.register('before_post_render', function (data) {
  if (!data.content) return data;
  data.content = data.content.replace(/```mermaid\s*([\s\S]*?)```/g, function (match, code) {
    return `{% mermaid %}\n${code.trim()}\n{% endmermaid %}`;
  });
  return data;
}, 9);

// 2. {% mermaid %} 标签插件：生成干净的 <div class="mermaid"> 容器
hexo.extend.tag.register('mermaid', function (args, content) {
  const code = content
    .replace(/\r\n/g, '\n')
    .trim();

  return `<div class="mermaid">\n${code}\n</div>`;
}, { ends: true });
