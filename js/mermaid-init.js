// Keep 只在 pjax 开启时调用 mermaid.init()，这里补上普通页面渲染。
(function () {
  if (typeof window.mermaid === 'undefined') {
    return;
  }
  if (!document.querySelector('.mermaid')) {
    return;
  }
  if (typeof window.mermaid.run === 'function') {
    window.mermaid.run({ querySelector: '.mermaid', suppressErrors: true });
  } else if (typeof window.mermaid.init === 'function') {
    window.mermaid.init(undefined, document.querySelectorAll('.mermaid'));
  }
})();
