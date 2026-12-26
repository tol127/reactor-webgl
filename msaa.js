'use strict';

(function (global) {

  function boot() {
    const canvas = document.getElementById('core');
    const R = canvas && canvas.__msaa;
    if (!R) return false;
    if (global.MSAA) return true;
    if (boot._inited) return true;
    boot._inited = true;

    try {
      const gl       = R.gl;
      const GL2      = !!R.GL2;
      const Bloom    = R.Bloom;
      const origSize = R.size;

      /* ---------- MSAA 核心 ---------- */
      let fbo = null, colorRB = null, depthRB = null;
      let w = 0, h = 0, samples = 8, enabled = false, resolveTarget = null;

      function destroy() {
        if (fbo)      gl.deleteFramebuffer(fbo);
        if (colorRB)  gl.deleteRenderbuffer(colorRB);
        if (depthRB)  gl.deleteRenderbuffer(depthRB);
        fbo = colorRB = depthRB = null; w = h = 0;
      }

      function createTarget(ww, hh, s) {
        destroy();
        const maxS = gl.getParameter(gl.MAX_SAMPLES) || 0;
        s = Math.max(0, Math.min(s, maxS));

        fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);

        colorRB = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, colorRB);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, s, gl.RGBA8, ww, hh);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, colorRB);

        depthRB = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, depthRB);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, s, gl.DEPTH24_STENCIL8, ww, hh);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depthRB);

        const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (st !== gl.FRAMEBUFFER_COMPLETE) {
          console.warn('[MSAA] FBO incomplete 0x' + st.toString(16));
          destroy(); enabled = false; return false;
        }
        w = ww; h = hh; samples = s; enabled = true;
        return true;
      }

      function resize(ww, hh, s, target) {
        resolveTarget = target || null;
        if (!GL2) { enabled = false; return false; }
        const maxS = gl.getParameter(gl.MAX_SAMPLES) || 0;
        if (maxS < 2) { destroy(); enabled = false; return false; }
        return createTarget(ww, hh, s);
      }

      function begin() {
        if (!enabled || !fbo) return false;
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, w, h);
        return true;
      }

      function resolve() {
        if (!enabled || !fbo) return false;
        const cur = Bloom.sceneFBO;
        if (!cur) return false;
        if (cur !== resolveTarget) resolveTarget = cur;
        const t = resolveTarget;
        if (w !== t.w || h !== t.h) {
          console.warn('[MSAA] resolve size mismatch', w, h, t.w, t.h);
          return false;
        }
        if (fbo === t.fbo) return false;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fbo);
        gl.blitFramebuffer(0, 0, w, h, 0, 0, t.w, t.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        return true;
      }

      /* ---------- patch Bloom.beginScene / endScene ---------- */
      const origBegin = Bloom.beginScene.bind(Bloom);
      const origEnd   = Bloom.endScene.bind(Bloom);

      Bloom.beginScene = function () {
        if (R.USE_MSAA && enabled && fbo) {
          begin();
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          return;
        }
        origBegin();
      };

      Bloom.endScene = function () {
        if (R.USE_MSAA && enabled) resolve();
        origEnd();
      };

      /* ---------- patch Bloom.resize ---------- */
      const origResize = Bloom.resize.bind(Bloom);
      Bloom.resize = function (ww, hh) {
        const origSS = R.FBO_SS;
        const forceOne = R.USE_MSAA && GL2 && origSS !== 1;
        try {
          if (forceOne) R.FBO_SS = 1;
          origResize(ww, hh);
        } finally {
          if (forceOne) R.FBO_SS = origSS;
        }

        if (R.USE_MSAA && GL2) {
          const f = Bloom.sceneFBO;
          if (f) resize(f.w, f.h, R.MSAA_SAMPLES, f);
          else   destroy();
        } else {
          destroy();
        }
        refreshBadge();
      };

      const wrappedSize = function () {
        origSize();
        refreshBadge();
      };

      function refreshBadge() {
        const el = document.getElementById('ssaa');
        const lb = document.getElementById('ssaa-label');
        if (!el) return;
      
        if (R.USE_MSAA) {
          if (lb) lb.textContent = 'MSAA';
          el.textContent = (GL2) ? samples + 'x' : '不可用';
        } else {
          if (lb) lb.textContent = 'SSAA';
          el.textContent = Bloom.ssaa + 'x';
        }
      }

      /* ---------- 对外接口（只暴露状态，配置真源在 app.js） ---------- */
      global.MSAA = {
        refresh: wrappedSize,
        get enabled() { return enabled; },
        get samples() { return samples; }
      };

      wrappedSize();
      new ResizeObserver(() => wrappedSize()).observe(canvas);

      return true;
    } catch (e) {
      console.warn('[MSAA] boot failed:', e);
      boot._inited = false;
      try { R.USE_MSAA = false; } catch (_) {}
      const sel = document.getElementById('set-msaa-on');
      if (sel) sel.value = '0';
      return false;
    }
  }

  if (!boot()) {
    const retry = () => { if (boot()) return; };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', retry, { once: true });
    }
    window.addEventListener('load', retry, { once: true });
    let tries = 0;
    const timer = setInterval(() => {
      if (boot() || ++tries > 50) clearInterval(timer);
    }, 100);
  }

})(window);