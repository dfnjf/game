/* =========================================================================
 * 荒核 RUSTCORE · 零号禁区（独立游戏版）— 静态配置数据与矢量图标库
 * 暴露 window.RC_DATA
 * ========================================================================= */
(function () {
  'use strict';

  function helmetSVG(opId) {
    const color = opId === 'medic' ? '#4de2b3' : (opId === 'anvil' ? '#f5b81e' : '#ff6a2b');
    const eye = opId === 'medic' ? '#4dffe0' : (opId === 'anvil' ? '#9be8ff' : '#ffb04d');
    let face = '';
    if (opId === 'raven') {
      face = `
        <rect x="32" y="38" width="56" height="20" rx="5" fill="#14181e" stroke="#5b6675" stroke-width="2.5"/>
        <circle cx="44" cy="48" r="5" fill="${eye}"/><circle cx="76" cy="48" r="5" fill="${eye}"/>
        <circle cx="60" cy="48" r="11" fill="${eye}"/><circle cx="57" cy="45" r="3.5" fill="#fff"/>
        <path d="M42,64 L78,64 L84,92 L72,104 L48,104 L36,92 Z" fill="#1b2028" stroke="#5b6675" stroke-width="2.5"/>
        <circle cx="60" cy="84" r="12" fill="#11151b" stroke="${color}" stroke-width="2.5"/>`;
    } else if (opId === 'medic') {
      face = `
        <rect x="55" y="20" width="10" height="24" rx="1" fill="${color}"/><rect x="48" y="27" width="24" height="10" rx="1" fill="${color}"/>
        <path d="M32,44 Q60,32 88,44 L85,64 Q60,72 35,64 Z" fill="#0d2224" stroke="${color}" stroke-width="2.5"/>
        <line x1="60" y1="37" x2="60" y2="67" stroke="${eye}" stroke-width="2"/><line x1="36" y1="52" x2="84" y2="52" stroke="${eye}" stroke-width="2"/>
        <path d="M44,70 L76,70 L80,96 L68,106 L52,106 L40,96 Z" fill="#1a2b2d" stroke="${color}" stroke-width="2.5"/>
        <circle cx="43" cy="90" r="8" fill="#122022" stroke="${eye}" stroke-width="2"/><circle cx="77" cy="90" r="8" fill="#122022" stroke="${eye}" stroke-width="2"/>`;
    } else {
      face = `
        <path d="M32,44 L38,24 L50,18 L70,18 L82,24 L88,44 L84,96 L72,110 L48,110 L36,96 Z" fill="#2b2922" stroke="#7a6f52" stroke-width="3"/>
        <rect x="40" y="23" width="40" height="7" fill="${color}"/>
        <path d="M38,48 L82,48 L82,62 L67,62 L67,84 L53,84 L53,62 L38,62 Z" fill="#0b1016" stroke="#7a6f52" stroke-width="2.5"/>
        <rect x="42" y="51" width="36" height="8" fill="${eye}"/>`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" aria-hidden="true">
      <path d="M28,46 C28,18 46,10 60,10 C74,10 92,18 92,46 L90,78 L30,78 Z" fill="#2d3440" stroke="#5e6978" stroke-width="3"/>
      <rect x="20" y="46" width="12" height="30" rx="3" fill="#1b2028" stroke="#5e6978" stroke-width="2"/>
      <rect x="88" y="46" width="12" height="30" rx="3" fill="#1b2028" stroke="#5e6978" stroke-width="2"/>
      ${face}
      <path d="M22,114 L34,104 L86,104 L98,114" fill="none" stroke="${color}" stroke-width="3"/>
    </svg>`;
  }

  const ICONS = {
    bullet: '<circle cx="22" cy="22" r="8" fill="currentColor"/><path d="M4 22h10M30 22h10M22 4v10M22 30v10" stroke="currentColor" stroke-width="3"/>',
    fork: '<path d="M22 40V22M22 22L10 8M22 22L22 5M22 22L34 8" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="round"/>',
    pierce: '<path d="M6 22h32M28 14l10 8-10 8" stroke="currentColor" stroke-width="4" fill="none"/><rect x="18" y="8" width="5" height="28" fill="currentColor" opacity=".5"/>',
    boom: '<circle cx="22" cy="22" r="9" fill="currentColor"/><path d="M22 3v8M22 33v8M3 22h8M33 22h8M9 9l6 6M29 29l6 6M35 9l-6 6M15 29l-6 6" stroke="currentColor" stroke-width="3"/>',
    zap: '<polygon points="25,2 8,24 21,24 17,42 36,17 23,17" fill="currentColor"/>',
    boot: '<path d="M8 6h14v16h14v10H8z" fill="currentColor"/>',
    shield: '<path d="M22 4l16 6v12c0 10-8 16-16 20C14 38 6 32 6 22V10z" fill="currentColor"/>',
    magnet: '<path d="M10 6v16a12 12 0 0024 0V6h-8v16a4 4 0 01-8 0V6z" fill="currentColor"/>',
    drone: '<circle cx="22" cy="22" r="7" fill="currentColor"/><circle cx="8" cy="8" r="6" fill="currentColor"/><circle cx="36" cy="8" r="6" fill="currentColor"/><circle cx="8" cy="36" r="6" fill="currentColor"/><circle cx="36" cy="36" r="6" fill="currentColor"/>',
    emp: '<circle cx="22" cy="22" r="6" fill="currentColor"/><circle cx="22" cy="22" r="14" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="22" cy="22" r="21" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="6 5"/>',
    heal: '<rect x="16" y="5" width="12" height="34" rx="2" fill="currentColor"/><rect x="5" y="16" width="34" height="12" rx="2" fill="currentColor"/>',
    mag: '<rect x="12" y="6" width="20" height="32" rx="3" fill="currentColor"/><rect x="15" y="11" width="14" height="4" fill="#111"/>'
  };

  const OPERATORS = [
    {
      id: 'raven', name: '渡鸦', code: 'R-07', role: '突击游骑兵', color: '#ff6a2b',
      passiveTitle: '战场嗅觉',
      passiveText: '移速 +10%，每次击杀回复 3 点护盾；脉冲雷引爆后 4 秒内自身伤害 +35%。',
      hpMul: 1, shBonus: 0, speedMul: 1.1, armor: 0, regen: 0, medMul: 1, dashCdMul: 0.78, dashImpact: 0, special: 'raven'
    },
    {
      id: 'medic', name: '锈医', code: 'V-13', role: '战地医师', color: '#4de2b3',
      passiveTitle: '生命循环',
      passiveText: '每秒回复 1.2 生命，医疗包效果 +50%；脉冲雷每命中一名敌人回复 6 点生命。',
      hpMul: 0.92, shBonus: 10, speedMul: 1.04, armor: 0, regen: 1.2, medMul: 1.5, dashCdMul: 1, dashImpact: 0, special: 'medic'
    },
    {
      id: 'anvil', name: '铁砧', code: 'K-09', role: '重装壁垒', color: '#f5b81e',
      passiveTitle: '重型装甲',
      passiveText: '生命上限 +45、护盾 +40、受伤降低 18%；冲刺撞击造成 95 伤害并击退。',
      hpMul: 1.45, shBonus: 40, speedMul: 0.92, armor: 0.18, regen: 0, medMul: 1, dashCdMul: 0.95, dashImpact: 95, special: 'anvil'
    }
  ];

  const WEAPONS = [
    {
      id: 'rifle', name: '铁雨 · 脉冲步枪', short: '脉冲步枪', type: '全自动步枪', color: '#ff8047',
      desc: '稳定均衡的全自动火力，适合中距离持续压制。',
      statsLabel: '伤害 22 · 射速 7.4/s',
      dmg: 22, interval: 0.135, count: 1, spread: 0.05, fan: 0.08, speed: 940, life: 0.95,
      mag: 32, reload: 1.2, pierce: 0, bulletR: 4, bColor: '#ffcf7d', crit: 0.12, chainBase: 0, barrel: 28
    },
    {
      id: 'rail', name: '长钉 · 磁轨狙击', short: '磁轨重狙', type: '贯穿重狙', color: '#53e0d4',
      desc: '单发高伤贯穿弹，天生贯穿 3 人，25% 暴击率与闪电跳弹。',
      statsLabel: '伤害 92 · 贯穿 3 · 暴击 25%',
      dmg: 92, interval: 0.8, count: 1, spread: 0.005, fan: 0, speed: 1580, life: 1.0,
      mag: 8, reload: 1.65, pierce: 3, bulletR: 5.5, bColor: '#7df5eb', crit: 0.25, chainBase: 0.5, barrel: 40
    },
    {
      id: 'shotgun', name: '碎骨 · 链锯霰弹', short: '链锯霰弹', type: '扇形霰弹', color: '#f5b81e',
      desc: '一次喷射 7 枚弹丸形成扇面弹幕，近距离清潮利器。',
      statsLabel: '7×14 伤害 · 扇形散射',
      dmg: 14, interval: 0.6, count: 7, spread: 0.02, fan: 0.56, speed: 840, life: 0.4,
      mag: 8, reload: 1.5, pierce: 0, bulletR: 3.6, bColor: '#ffb066', crit: 0.1, chainBase: 0, barrel: 24
    },
    {
      id: 'arc', name: '特斯拉 · 电弧枪', short: '电弧枪', type: '能量脉冲', color: '#53e0d4',
      desc: '高频电浆脉冲弹，命中自带 40% 概率触发跳跃闪电链。',
      statsLabel: '伤害 18 · 闪电链 40%',
      dmg: 18, interval: 0.105, count: 1, spread: 0.035, fan: 0, speed: 1120, life: 0.8,
      mag: 48, reload: 1.3, pierce: 0, bulletR: 4.5, bColor: '#53e0d4', crit: 0.1, chainBase: 0.4, barrel: 26
    }
  ];

  const UPGRADES = [
    { key: 'multishot', max: 5, name: '多管分流', icon: 'fork', color: '#ff9c3a', desc: '每次射击额外发射 1 枚弹道，单发伤害微调 6%。', stat: (lv) => `弹道数 ${1 + lv} → ${2 + lv}` },
    { key: 'pierce', max: 4, name: '钨芯穿甲弹', icon: 'pierce', color: '#53e0d4', desc: '子弹可额外贯穿敌人继续飞行，直线贯穿高效清怪。', stat: (lv) => `额外贯穿 ${lv} → ${lv + 1}` },
    { key: 'firerate', max: 6, name: '超载击发线圈', icon: 'bullet', color: '#f5b81e', desc: '射击速度提升 20%，火力密度显著增强。', stat: (lv) => `射速加成 +${lv * 20}% → +${(lv + 1) * 20}%` },
    { key: 'explosive', max: 4, name: '高爆燃烧弹头', icon: 'boom', color: '#ff5a1f', desc: '子弹命中时引爆冲击波，对周围敌人造成溅射伤害。', stat: (lv) => `溅射半径 ${62 + lv * 12} → ${62 + (lv + 1) * 12}` },
    { key: 'chain', max: 5, name: '特斯拉电弧', icon: 'zap', color: '#53e0d4', desc: '命中时释放高压闪电，在多个相邻敌人之间跳跃传导。', stat: (lv) => `闪电概率 ${Math.round(Math.min(60, 22 * lv) + (lv === 0 ? 0 : 0)) || 0}% → ${Math.round(Math.min(60, 22 * (lv + 1)))}%` },
    { key: 'speed', max: 4, name: '液氮推进器', icon: 'boot', color: '#4de2b3', desc: '移动速度 +11%，推进冲刺冷却时间缩短 13%。', stat: (lv) => `移速加成 +${lv * 11}% → +${(lv + 1) * 11}%` },
    { key: 'hp', max: 5, name: '复合陶瓷装甲', icon: 'shield', color: '#4de2b3', desc: '生命上限 +25 并立即回复 30 生命，护盾上限 +15。', stat: () => '生命上限 +25 · 护盾 +15' },
    { key: 'magnet', max: 4, name: '强磁拾荒立场', icon: 'magnet', color: '#f5b81e', desc: '辐射结晶吸附范围扩大 50%，经验获取效率提升 15%。', stat: (lv) => `拾取范围 +${lv * 50}% → +${(lv + 1) * 50}%` },
    { key: 'drone', max: 3, name: '伴生浮游炮', icon: 'drone', color: '#53e0d4', desc: '部署一架环绕自身飞行的自动炮塔，持续狙击敌人。', stat: (lv) => `浮游炮数量 ${lv} → ${lv + 1}` },
    { key: 'emp', max: 4, name: 'EMP 电容扩容', icon: 'emp', color: '#baff3d', desc: '脉冲雷伤害与半径提升，冷却时间缩短 18%。', stat: (lv) => `冷却缩减 ${lv * 18}% → ${(lv + 1) * 18}%` },
    { key: 'regen', max: 4, name: '纳米自修复液', icon: 'heal', color: '#4de2b3', desc: '立即恢复 40 生命，并获得每秒 1.3 点持续再生。', stat: (lv) => `每秒回血 ${(lv * 1.3).toFixed(1)} → ${((lv + 1) * 1.3).toFixed(1)}` },
    { key: 'mag', max: 4, name: '快拆扩容弹匣', icon: 'mag', color: '#f5b81e', desc: '弹匣容量 +35%，换弹耗时减少 14%。', stat: (lv) => `弹匣扩容 Lv.${lv} → Lv.${lv + 1}` }
  ];

  // 超武进化：主武器专属质变形态，前置模组达到指定等级后在升级池中保底出现
  const EVOLVES = {
    rifle: {
      key: '__evo', req: 'multishot', reqLv: 3, icon: 'fork', color: '#ffd34d',
      name: '蜂巢风暴 · 进化', short: '蜂巢风暴',
      desc: '前置：多管分流 Lv.3。射出双列高密弹幕，弹着点留下灼烧火域持续烧蚀敌群。',
      stat: () => '弹道大幅扩展 · 灼烧火域'
    },
    rail: {
      key: '__evo', req: 'pierce', reqLv: 3, icon: 'pierce', color: '#ffd34d',
      name: '奇点贯穿 · 进化', short: '奇点重狙',
      desc: '前置：钨芯穿甲弹 Lv.3。磁轨弹近乎无限贯穿，每次贯穿终点引发引力坍缩，将周围敌人向中心撕扯并造成巨额伤害。',
      stat: () => '超远贯穿 · 引力坍缩爆炸'
    },
    shotgun: {
      key: '__evo', req: 'explosive', reqLv: 3, icon: 'boom', color: '#ffd34d',
      name: '熔核龙息 · 进化', short: '熔核霰弹',
      desc: '前置：高爆燃烧弹头 Lv.3。弹丸增至 11 枚并带有爆裂破片，命中点燃目标持续灼烧。',
      stat: () => '11 枚爆裂弹丸 · 引燃 DoT'
    },
    arc: {
      key: '__evo', req: 'chain', reqLv: 3, icon: 'zap', color: '#ffd34d',
      name: '雷神之怒 · 进化', short: '雷神电弧',
      desc: '前置：特斯拉电弧 Lv.3。每次命中 100% 触发闪电链，跳跃目标数 +4，并额外向附近敌人劈落 3 道天雷。',
      stat: () => '100% 闪电链 · 天雷审判'
    }
  };

  window.RC_DATA = {
    helmetSVG, ICONS, OPERATORS, WEAPONS, UPGRADES, EVOLVES,
    LS_CAREER: 'rustcore_career_v2',
    LS_PREFS: 'rustcore_prefs_v2'
  };
})();
