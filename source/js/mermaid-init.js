// Mermaid 图表渲染与移动端缩放画布
(function () {
  'use strict';

  var panzoomInstances = new WeakMap();

  function createMermaidToolbar(target) {
    if (target.querySelector(':scope > .mermaid-toolbar')) {
      return;
    }

    var toolbar = document.createElement('div');
    toolbar.className = 'mermaid-toolbar';
    toolbar.setAttribute('aria-label', '图表操作');
    toolbar.innerHTML =
      '<button type="button" class="mermaid-action" data-action="zoom-in" aria-label="放大图表">＋</button>' +
      '<button type="button" class="mermaid-action" data-action="zoom-out" aria-label="缩小图表">−</button>' +
      '<button type="button" class="mermaid-action" data-action="reset" aria-label="恢复原始大小">重置</button>' +
      '<button type="button" class="mermaid-action" data-action="fullscreen" aria-label="全屏查看图表">全屏</button>';
    target.insertBefore(toolbar, target.firstChild);

    toolbar.addEventListener('click', function (event) {
      var button = event.target.closest('[data-action]');
      if (!button) return;

      var svg = target.querySelector('svg');
      var panzoom = panzoomInstances.get(target);

      if (button.dataset.action === 'zoom-in' && panzoom) {
        panzoom.zoom(panzoom.getScale() * 1.25);
      } else if (button.dataset.action === 'zoom-out' && panzoom) {
        panzoom.zoom(panzoom.getScale() / 1.25);
      } else if (button.dataset.action === 'reset' && panzoom) {
        panzoom.reset();
      } else if (button.dataset.action === 'fullscreen') {
        toggleMermaidFullscreen(target);
      }
    });
  }

  function toggleMermaidFullscreen(target) {
    if (target.classList.contains('mermaid-expanded')) {
      target.classList.remove('mermaid-expanded');
      document.body.classList.remove('mermaid-fullscreen-open');
      target.querySelector('[data-action="fullscreen"]').textContent = '全屏';
      return;
    }

    target.classList.add('mermaid-expanded');
    document.body.classList.add('mermaid-fullscreen-open');
    target.querySelector('[data-action="fullscreen"]').textContent = '退出';

    var closeOnEscape = function (event) {
      if (event.key === 'Escape') {
        target.classList.remove('mermaid-expanded');
        document.body.classList.remove('mermaid-fullscreen-open');
        target.querySelector('[data-action="fullscreen"]').textContent = '全屏';
        document.removeEventListener('keydown', closeOnEscape);
      }
    };
    document.addEventListener('keydown', closeOnEscape);

    var panzoom = panzoomInstances.get(target);
    if (panzoom) {
      setTimeout(function () { panzoom.reset(); }, 50);
    }
  }

  function setupPanzoom(target) {
    var svg = target.querySelector('svg');
    if (!svg || typeof window.Panzoom !== 'function') {
      return;
    }

    var oldPanzoom = panzoomInstances.get(target);
    if (oldPanzoom && target.__panzoomSvg === svg) {
      return;
    }
    if (oldPanzoom) {
      oldPanzoom.destroy();
    }

    svg.style.maxWidth = 'none';
    svg.style.width = '100%';
    svg.style.height = 'auto';

    var panzoom = window.Panzoom(svg, {
      canvas: true,
      cursor: 'grab',
      maxScale: 5,
      minScale: 1,
      panOnlyWhenZoomed: true,
      pinchAndPan: true
    });

    panzoomInstances.set(target, panzoom);
    target.__panzoomSvg = svg;

    target.parentElement && target.parentElement.classList.add('mermaid-interactive');

    target.addEventListener('wheel', panzoom.zoomWithWheel, { passive: false });
  }

  function setupRenderedMermaids() {
    document.querySelectorAll('.mermaid').forEach(function (target) {
      createMermaidToolbar(target);
      setupPanzoom(target);
    });
  }

  function renderAllMermaid() {
    var targets = document.querySelectorAll('.mermaid');
    if (!targets || targets.length === 0) return;

    if (typeof window.mermaid === 'undefined') {
      setTimeout(renderAllMermaid, 100);
      return;
    }

    window.mermaid.initialize({
      startOnLoad: false,
      theme: 'default',
      securityLevel: 'loose',
      fontFamily: 'inherit',
      flowchart: { htmlLabels: true, useMaxWidth: true },
      sequence: { useMaxWidth: true, mirrorActors: false }
    });

    var renderPromise;
    if (typeof window.mermaid.run === 'function') {
      renderPromise = window.mermaid.run({ nodes: targets, suppressErrors: false });
    } else if (typeof window.mermaid.init === 'function') {
      renderPromise = Promise.resolve(window.mermaid.init(undefined, targets));
    }

    if (renderPromise && typeof renderPromise.then === 'function') {
      renderPromise.then(setupRenderedMermaids).catch(function (err) {
        console.error('Mermaid render error:', err);
      });
    } else {
      setTimeout(setupRenderedMermaids, 0);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      renderAllMermaid();
      setTimeout(setupRenderedMermaids, 300);
      setTimeout(setupRenderedMermaids, 1200);
    });
  } else {
    renderAllMermaid();
    setTimeout(setupRenderedMermaids, 300);
    setTimeout(setupRenderedMermaids, 1200);
  }

  window.addEventListener('load', function () {
    renderAllMermaid();
    setTimeout(setupRenderedMermaids, 300);
  });
  window.addEventListener('pjax:complete', renderAllMermaid);
  window.addEventListener('pjax:success', renderAllMermaid);

  setInterval(setupRenderedMermaids, 1000);
})();
