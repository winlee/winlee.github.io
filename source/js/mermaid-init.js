// Mermaid 图表自动初始化与渲染引擎
(function () {
  'use strict';

  function renderAllMermaid() {
    var targets = document.querySelectorAll('.mermaid');
    if (!targets || targets.length === 0) {
      return;
    }

    if (typeof window.mermaid === 'undefined') {
      // 脚本未加载完成时轮询等待
      setTimeout(renderAllMermaid, 100);
      return;
    }

    try {
      window.mermaid.initialize({
        startOnLoad: false,
        theme: 'default',
        securityLevel: 'loose',
        fontFamily: 'inherit',
        flowchart: {
          htmlLabels: true,
          useMaxWidth: true
        }
      });

      if (typeof window.mermaid.run === 'function') {
        window.mermaid.run({
          nodes: targets,
          suppressErrors: false
        }).catch(function (err) {
          console.error('Mermaid render error:', err);
        });
      } else if (typeof window.mermaid.init === 'function') {
        window.mermaid.init(undefined, targets);
      }
    } catch (err) {
      console.error('Mermaid initialize/run error:', err);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderAllMermaid);
  } else {
    renderAllMermaid();
  }

  window.addEventListener('load', renderAllMermaid);
  window.addEventListener('pjax:complete', renderAllMermaid);
  window.addEventListener('pjax:success', renderAllMermaid);
})();
