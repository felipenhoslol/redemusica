// Onboarding tutorial — shown ONCE exclusively for brand-new accounts (never for existing users)
import { ICONS } from './icons.js';
import { animateSpring, reducedMotion } from './motion.js';
import { catLogoHtml } from './logo.js';

const PENDING_KEY = 'rmsn_onboarding_pending';
const DONE_KEY = 'rmsn_onboarding_done_v1';

export function markAccountAsNewForTutorial() {
  try { localStorage.setItem(PENDING_KEY, '1'); } catch { /* ignore */ }
}

const STEPS = [
  {
    icon: null, // cat logo
    title: 'Bem-vindo à rede de música!',
    desc: 'Poste o que está ouvindo, compartilhe letras, fotos e vídeos com quem curte música de verdade.',
    accent: '#7c3aed',
  },
  {
    icon: `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>`,
    title: 'Desafios & Quiz Relâmpago',
    desc: 'Adivinhe 10 músicas de um artista no menor tempo, complete o Desafio de 30 Dias e monte seus Rankings por estrelas.',
    accent: '#9333ea',
  },
  {
    icon: ICONS.vinylWall,
    title: 'Monte o Mural do seu Perfil',
    desc: 'Personalize seu perfil arrastando músicas, álbuns, artistas, fotos e reviews no seu mural e compare sintonia com amigos.',
    accent: '#a855f7',
  },
  {
    icon: ICONS.chat,
    title: 'Chat com Músicas e Desafios',
    desc: 'Siga pessoas na aba Pesquisar para mandar músicas com prévia, vídeos e convites de desafio direto na conversa.',
    accent: '#7c3aed',
  },
];

export function maybeShowOnboarding(userId) {
  try {
    if (localStorage.getItem(PENDING_KEY) !== '1') return;
    const done = JSON.parse(localStorage.getItem(DONE_KEY) || '{}');
    if (userId && done[userId]) {
      localStorage.removeItem(PENDING_KEY);
      return;
    }
  } catch { return; }

  let step = 0;
  const root = document.createElement('div');
  root.className = 'ob-overlay';
  root.id = 'onboarding-overlay';

  const close = () => {
    try {
      localStorage.removeItem(PENDING_KEY);
      if (userId) {
        const done = JSON.parse(localStorage.getItem(DONE_KEY) || '{}');
        done[userId] = true;
        localStorage.setItem(DONE_KEY, JSON.stringify(done));
      }
    } catch { /* ignore */ }
    root.classList.remove('open');
    setTimeout(() => root.remove(), reducedMotion() ? 0 : 180);
  };

  const renderStep = (dir = 0) => {
    const cur = STEPS[step];
    const isLast = step === STEPS.length - 1;
    root.innerHTML = `
      <div class="ob-scrim" data-ob-close></div>
      <div class="ob-card" role="dialog" aria-modal="true" aria-label="Tutorial inicial">
        <button type="button" class="ob-skip" data-ob-close>Pular</button>
        <div class="ob-body" id="ob-body">
          <div class="ob-icon-wrap" style="--ob-accent:${cur.accent}">
            ${cur.icon ? cur.icon : catLogoHtml({ mood: 'happy' })}
          </div>
          <h2 class="ob-title">${cur.title}</h2>
          <p class="ob-desc">${cur.desc}</p>
        </div>
        <div class="ob-dots" aria-hidden="true">
          ${STEPS.map((_, i) => `<span class="ob-dot${i === step ? ' active' : ''}"></span>`).join('')}
        </div>
        <div class="ob-actions">
          ${step > 0 ? `<button type="button" class="doodle-btn doodle-btn-secondary ob-prev" data-ob-prev>Voltar</button>` : ''}
          <button type="button" class="ob-next" data-ob-next>${isLast ? 'Começar!' : 'Próximo'}</button>
        </div>
      </div>`;

    const body = root.querySelector('#ob-body');
    if (dir && body && !reducedMotion()) {
      animateSpring(body, [
        { opacity: 0, transform: `translate3d(${dir * 18}px, 0, 0)` },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ], 'smooth');
    }
  };

  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-ob-close]')) { close(); return; }
    if (e.target.closest('[data-ob-prev]') && step > 0) { step -= 1; renderStep(-1); return; }
    if (e.target.closest('[data-ob-next]')) {
      if (step < STEPS.length - 1) { step += 1; renderStep(1); }
      else close();
    }
  });

  renderStep(0);
  document.body.appendChild(root);
  requestAnimationFrame(() => {
    root.classList.add('open');
    const card = root.querySelector('.ob-card');
    if (card && !reducedMotion()) {
      animateSpring(card, [
        { opacity: 0, transform: 'translate3d(0, 18px, 0) scale(0.96)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ], 'smooth');
    }
  });
}
