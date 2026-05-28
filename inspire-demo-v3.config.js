/**
 * inspire-demo-v3 快速迭代配置
 * ─────────────────────────────
 * 改首页布局 / AI 浮层尺寸：改这里 → 刷新页面
 * 改颜色 / 圆角 / 间距视觉：改 inspire-demo-v3.css 顶部 :root
 * 改交互逻辑：改 inspire-demo-v3.js 对应分区
 */
window.INSPIRE_V3 = {
  home: {
    contentPadX: 32,        // 主内容区左右留白
    gridGap: 2,             // 瀑布流列间距 & 图片间距
    imgRadius: 2,           // 图片默认圆角
    cornerRadius: 12,         // 左列首图左上 / 右列首图右上圆角
    filterToGridGap: 10,    // 搜索框与图片区间距
    masonryBreakpoint: 1400,  // ≥此宽度 5 列，否则 4 列
    masonryColsLg: 5,
    masonryColsSm: 4,
  },
  aiFloat: {
    width: 284,
    height: 126,
    right: 32,
    bottom: 24,
    radius: 12,
    innerRadius: 10,
    contentPadBottom: 166,  // 主内容底部留白，避免被浮层挡住
  },
  repos: {
    home: 'repo-v3/home',
    detailHero: 'repo-v3/home/13.png',
    styleTransferSource: 'images-v3/style-transfer-source.png',
    styleTransferResult: 'images-v3/style-transfer-result.png',
    christmasReuseEffect: 'images-v3/christmas-reuse-effect.png',
    christmas: 'repo-v3/christmas',
  },
  generate: {
    panelWidth: 346,
    heroTitle: '做设计，小灵最拿手!',
    heroSubtitle: '输入你的想法后，为你找灵感做设计',
    panelTitle: '新对话',
    skillsLabel: '试试这些灵感Skills',
    inputPlaceholderPrefix: '我要',
    inputPlaceholderCycle: [
      '我要做一个炫酷的圣诞节海报',
      '我要找高质量的圣诞节海报',
      '我要做一个圣诞海报的完整设计提案',
    ],
    skills: [
      { label: '找优质灵感', icon: 'search', color: '#6479FF', prompt: '帮我找一些高质量的设计灵感' },
      { label: '设计分析', icon: 'filter', color: '#9D64FF', prompt: '帮我分析一下这个设计的优缺点' },
      { label: '营销设计提案', icon: 'inspiration', color: '#7664FF', prompt: '给我一个营销设计提案' },
      { label: '产品设计提案', icon: 'inspiration', color: '#7664FF', prompt: '给我一个产品设计提案' },
      { label: '做设计汇报', icon: 'report', color: '#FF9F64', prompt: '帮我准备一个设计汇报' },
      { label: '全部 Skills', icon: 'package', color: '#7C889C', prompt: '' },
    ],
  },
  copy: {
    aiPlaceholder: '说说你的想法...',
    searchPlaceholder: '搜索灵感',
    homeTitle: 'Good References，Make Good Design!',
    inspirationCount: '215,356',
    inspirationCountLabel: '灵感',
    styleTransferDefaultDesc: '我想要将这个海报，替换成图片中的风格',
    aiHints: [
      '我要为淘金币签到玩法做新方案，提升签到率',
      '给我推荐一些吊炸天的灵感！',
      '又被老板骂了，有没有什么好的解法给我！',
    ],
  },
};

function applyInspireV3UiTokens() {
  const r = document.documentElement;
  const h = INSPIRE_V3.home;
  const a = INSPIRE_V3.aiFloat;
  r.style.setProperty('--home-content-pad-x', h.contentPadX + 'px');
  r.style.setProperty('--home-grid-gap', h.gridGap + 'px');
  r.style.setProperty('--home-img-radius', h.imgRadius + 'px');
  r.style.setProperty('--home-corner-radius', h.cornerRadius + 'px');
  r.style.setProperty('--home-filter-grid-gap', h.filterToGridGap + 'px');
  r.style.setProperty('--ai-float-width', a.width + 'px');
  r.style.setProperty('--ai-float-height', a.height + 'px');
  r.style.setProperty('--ai-float-right', a.right + 'px');
  r.style.setProperty('--ai-float-bottom', a.bottom + 'px');
  r.style.setProperty('--ai-float-radius', a.radius + 'px');
  r.style.setProperty('--ai-float-inner-radius', a.innerRadius + 'px');
  r.style.setProperty('--home-content-pad-bottom', a.contentPadBottom + 'px');
  r.style.setProperty('--panel-w', INSPIRE_V3.generate.panelWidth + 'px');
}

applyInspireV3UiTokens();
