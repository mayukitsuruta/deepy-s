(() => {
  // 画面に入ったら .active を付けて、CSSのtransitionを動かす
  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        requestAnimationFrame(() => entry.target.classList.add('active'));
        io.unobserve(entry.target); // 1回だけ再生
      }
    });
  }, { threshold: 0.6 });

  // 後から追加された要素にも使えるように外に出しておく
  window.observeShine = (root = document) => {
    root.querySelectorAll('.shine-text:not(.active)').forEach((el) => io.observe(el));
  };

  // 読み込みが終わってから監視を始める
  if (document.readyState === 'complete') {
    window.observeShine();
  } else {
    window.addEventListener('load', () => window.observeShine());
  }
})();
