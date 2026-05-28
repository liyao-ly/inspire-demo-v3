/**
 * inspire-demo-v3 交互逻辑
 * 分区：1 资源 → 2 状态 → 3 渲染 → 4 画布 → 5 AI
 */
// ═══════════════════════════════════════
// 1. 资源仓库
// ═══════════════════════════════════════
const HOME_REPO_DIR = INSPIRE_V3.repos.home;
const DETAIL_HERO_SRC = INSPIRE_V3.repos.detailHero;
const STYLE_TRANSFER_SOURCE = INSPIRE_V3.repos.styleTransferSource;
const STYLE_TRANSFER_RESULT = INSPIRE_V3.repos.styleTransferResult;
const STYLE_TRANSFER_DEFAULT_DESC = INSPIRE_V3.copy.styleTransferDefaultDesc;

function _numFromPath(src){
  const m = String(src).match(/\/(\d+)\.[^/]+$/);
  return m ? parseInt(m[1], 10) : 1e9;
}

function _repoSrc(path){
  const base = String(path).split('?')[0];
  const v = window.REPO_MTIMES && window.REPO_MTIMES[base];
  return v ? `${base}?v=${v}` : base;
}
function _refreshImgSrc(img){
  if(!img)return;
  const base=(img.getAttribute('src')||img.src||'').split('?')[0];
  if(!base)return;
  const next=_repoSrc(base);
  if(img.getAttribute('src')!==next)img.src=next;
}
function _patchMsgsAssetUrls(msgs){
  if(!Array.isArray(msgs)||!window.REPO_MTIMES)return;
  const re=/src="(images-v3\/[^"?]+)"/g;
  msgs.forEach(m=>{
    if(!m.html)return;
    m.html=m.html.replace(re,(_,path)=>`src="${_repoSrc(path)}"`);
  });
}

let _manifestLoading=null;
function reloadManifest(){
  if(_manifestLoading) return _manifestLoading;
  _manifestLoading=fetch('repo-v3/manifest.js?'+Date.now(),{cache:'no-store'})
    .then(r=>{if(!r.ok)throw new Error('manifest load failed');return r.text();})
    .then(code=>{new Function(code)();})
    .catch(err=>{console.warn('[repo] manifest reload failed',err);})
    .finally(()=>{_manifestLoading=null;});
  return _manifestLoading;
}

// ═══════════════════════════════════════
// 2. 应用状态 & 路由
// ═══════════════════════════════════════
function _buildRepo(name, prefix){
  const arr = (window.REPOS && window.REPOS[name]) || [];
  return arr.map((src, i) => ({ id: i+1, src: _repoSrc(src), title: prefix + (i+1), tag: name, sub: '设计参考' }));
}

function _buildRepoSrcs(name){
  return ((window.REPOS && window.REPOS[name]) || [])
    .slice()
    .sort((a, b) => _numFromPath(a) - _numFromPath(b))
    .map(src => _repoSrc(src));
}

function _buildSortedRepo(name, prefix){
  return _buildRepoSrcs(name).map((src, i) => ({
    id: i + 1,
    src,
    title: prefix + (i + 1),
    tag: name,
    sub: '设计参考',
    order: _numFromPath(src)
  }));
}

function _buildHomeImages(){
  const arr = ((window.REPOS && window.REPOS.home) || [])
    .filter(src => String(src).startsWith(HOME_REPO_DIR + '/'))
    .slice()
    .sort((a, b) => _numFromPath(a) - _numFromPath(b));
  return arr.map((src, i) => ({
    id: i + 1,
    src: _repoSrc(src),
    title: '灵感' + (i + 1),
    tag: 'home',
    sub: '设计参考',
    order: _numFromPath(src)
  }));
}

let homeImages     = _buildHomeImages();
let resultImages   = _buildRepo('home-results-1',    '推荐');
let detailRelated  = _buildRepo('detail-series',   '同系列');
let detailSimilar  = _buildRepo('detail-similar',  '相似灵感');
let detailFeatured = _buildRepo('detail-featured', '精选');
let state={page:'home',mainTab:'inspire',subTab:'latest',selectedImg:null,selectedImgSrc:null,panelOpen:true,aiCtx:'home',homeGridRepo:null,dirResultsMode:false,dirTab:0,generateLeftView:'hero',leftViewStack:[],detailTab:0,solutionMode:null,solutionReturnPage:null,currentProjectId:null,detailOverlay:null,chatHistoryOpen:false,reuseSceneDesc:null};
let _detailThumbWheelAccum=0;
let _detailThumbWheelCooldown=0;
let _reuseReqCtx=null;
const REUSE_OUTPUT_MAX_W=2400;
const REUSE_OUTPUT_MAX_H=3000;
const REUSE_CANVAS_REF_DISPLAY_W=300;
const DIR_TABS=[
  {label:'设计方向1：盲盒签到',repo:'home-results-1'},
  {label:'设计方向2：连签打卡挑战',repo:'home-results-2'},
  {label:'设计方向3：签到成就徽章',repo:'home-results-3'}
];
const CHRISTMAS_REPO='christmas';
const CHRISTMAS_GALLERY_TITLE='圣诞节海报参考';
const DIR_VIEW_KEY='inspire_dir_view';
const PROJECTS_STORAGE_KEY='inspire_v3_projects';
const CURRENT_PROJECT_KEY='inspire_v3_current_project';
let projects=[];
function _tabLabel(key){
  return {inspire:'推荐',generate:'AI发现',project:'项目',collection:'收藏'}[key]||'';
}
function _syncNavTabActive(tabKey){
  const label=_tabLabel(tabKey);
  document.querySelectorAll('.nav-tab').forEach(b=>b.classList.toggle('active',b.textContent===label));
}
function _projectDisplayTitle(text){
  const t=String(text||'').trim();
  if(!t)return '新对话';
  return t.length>28?t.slice(0,28)+'…':t;
}
function _firstSceneUserText(msgs){
  if(!Array.isArray(msgs))return '';
  for(const m of msgs){
    if(m.role!=='user')continue;
    const t=String(m.text||'').trim();
    if(t&&!/^复用灵感/.test(t))return t;
  }
  return '';
}
function _hasTaobaoCoinReuseContext(){
  if(state.reuseSceneDesc&&String(state.reuseSceneDesc).includes('淘金币'))return true;
  const pools=[aiMsgs,generateAiMsgs];
  if(state.currentProjectId){
    const p=projects.find(x=>x.id===state.currentProjectId);
    if(p?.messages)pools.push(p.messages);
  }
  return pools.some(msgs=>Array.isArray(msgs)&&msgs.some(m=>{
    if(m.role!=='user')return false;
    return String(m.text||'').includes('淘金币');
  }));
}
function _hasChristmasReuseContext(){
  if(_reuseReqCtx?.isChristmasReuse)return true;
  if(state.homeGridRepo===CHRISTMAS_REPO)return true;
  if(state.reuseSceneDesc&&String(state.reuseSceneDesc).includes('圣诞'))return true;
  const pools=[aiMsgs,generateAiMsgs];
  if(state.currentProjectId){
    const p=projects.find(x=>x.id===state.currentProjectId);
    if(p?.messages)pools.push(p.messages);
  }
  return pools.some(msgs=>Array.isArray(msgs)&&msgs.some(m=>{
    if(m.role!=='user')return false;
    return String(m.text||'').includes('圣诞');
  }));
}
function _reuseEffectImageSrc(){
  const path=_hasChristmasReuseContext()
    ?(INSPIRE_V3.repos.christmasReuseEffect||'images-v3/christmas-reuse-effect.png')
    :'images-v3/solution-reuse-effect.png';
  return _repoSrc(path);
}
function _isGenerateLeftPanelActive(){
  return _isGenerateContext()&&(state.generateLeftView||'hero')!=='hero';
}
function _shouldSkipReuseRequirementFromDir(prevView){
  return _hasTaobaoCoinReuseContext()&&prevView==='dir';
}
function _isReuseCanvasDirectGenerate(){
  return !!_reuseReqCtx?.directGenerate;
}
function _prepareAutoReuseGeneration(imgSrc){
  const sceneDesc=_ensureReuseSceneDesc()||'淘金币签到玩法';
  _reuseReqCtx={
    ...(_reuseReqCtx||{}),
    pending:false,
    confirmed:true,
    directGenerate:true,
    imgSrc,
    sceneDesc,
    reqText:sceneDesc,
    uploadSrc:'',
    uploadUrl:'',
    userUploaded:false
  };
  state.reuseSceneDesc=sceneDesc;
  state.aiCtx='solution';
  const projectText=sceneDesc||'复用灵感，生成方案';
  if(!state.currentProjectId)createProjectFromFirstMessage(projectText);
  else saveCurrentProject();
}
function _ensureReuseSceneDesc(){
  if(state.reuseSceneDesc)return state.reuseSceneDesc;
  const fromMsgs=_firstSceneUserText(aiMsgs)||_firstSceneUserText(generateAiMsgs);
  if(fromMsgs){
    state.reuseSceneDesc=fromMsgs;
    return fromMsgs;
  }
  if(state.currentProjectId){
    const p=projects.find(x=>x.id===state.currentProjectId);
    if(p){
      const fromProject=_firstSceneUserText(p.messages)||String(p.firstMessage||'').trim();
      if(fromProject&&!/^复用灵感/.test(fromProject)){
        state.reuseSceneDesc=fromProject;
        return fromProject;
      }
    }
  }
  return '';
}
function _goSolutionReusePage(leftSrc,opts={}){
  _ensureReuseSceneDesc();
  saveCurrentProject();
  state.solutionMode=null;
  state.page='solution';
  state.aiCtx='solution';
  state.generateLeftView='hero';
  state.dirResultsMode=false;
  saveDirViewState();
  render().then(()=>startSolutionGenDialog(leftSrc,opts));
}
function _reuseSceneLabel(){
  const raw=state.reuseSceneDesc||_reuseReqCtx?.sceneDesc||'';
  if(raw)return _projectDisplayTitle(raw);
  if(state.currentProjectId){
    const p=projects.find(x=>x.id===state.currentProjectId);
    if(p?.title&&p.title!=='新对话')return p.title.replace(/项目$/,'')||p.title;
  }
  return '淘金币';
}
function _solutionPageTitle(){
  const label=_reuseSceneLabel();
  if(state.currentProjectId){
    const p=projects.find(x=>x.id===state.currentProjectId);
    if(p?.title)return p.title.endsWith('项目')?p.title:`${p.title}项目`;
  }
  return `${label}项目`;
}
function _navigateToGenerateForReuse(fromPage){
  if(fromPage==='generate'&&state.mainTab==='generate')return;
  _switchAiMsgs(fromPage,'generate');
  state.mainTab='generate';
  state.page='generate';
  state.aiCtx='home';
  _syncNavTabActive('generate');
}
function _reuseReqUploadIconSvg(size=30){
  return `<img class="reuse-upload-icon-img" src="icons-v3/addimage-muted.svg" width="${size}" height="${size}" alt="" aria-hidden="true">`;
}
const REUSE_UPLOAD_ICON_MUTED_SVG=`<svg class="reuse-upload-icon-muted" width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M7.24797341875,1.610256076L14.99951271875,1.610256076C17.69190071875,1.610256076,19.87451171875,3.792867925,19.87451171875,6.485256225L19.87451171875,12.017780125C19.87451171875,12.501030125,19.48276171875,12.892780125,18.99951171875,12.892780125C18.51626171875,12.892780125,18.12451171875,12.501030125,18.12451171875,12.017780125L18.12451171875,6.485256225C18.12451171875,4.759366025,16.72540071875,3.3602559249999997,14.99951271875,3.3602559249999997L7.23522231875,3.360163225C6.65369601875,3.351688025,6.17328211875,3.3469417249999998,5.80136061875,3.345664425L5.43902201875,3.345634225C5.17353011875,3.346735025,4.99991891875,3.350624125,4.92373561875,3.357106125C4.24337671875,3.414992925,3.88253471875,3.519285725,3.45846941875,3.746078225C2.95910241875,4.013142625,2.57242801875,4.399817025,2.30536361875,4.899184225C1.98623641875,5.495900125,1.87451171875,6.074457625,1.87451171875,7.567997425L1.87451171875,12.812457125C1.87451171875,14.305994125,1.98623641875,14.884553125,2.30536361875,15.481268125C2.57242801875,15.980635125,2.95910241875,16.367309125,3.45846941875,16.634374125C4.05518581875,16.953502125,4.63374331875,17.065225124999998,6.12728211875,17.065225124999998L12.04192271875,17.065225124999998C12.52517271875,17.065225124999998,12.91692271875,17.456976125,12.91692271875,17.940225125C12.91692271875,18.423475125,12.52517271875,18.815225125,12.04192271875,18.815225125L6.12728211875,18.815225125C4.36955501875,18.815225125,3.51807211875,18.650797125,2.63317131875,18.177547125C1.82883481875,17.747383125,1.19235471875,17.110903125,0.76219057875,16.306567125C0.28894069875,15.421667125,0.12451171875,14.570184125,0.12451171875,12.812457125L0.12451171875,7.567997425C0.12451171875,5.810269325,0.28894069875,4.958786525,0.76219057875,4.073885925C1.19235471875,3.269549225,1.82883481875,2.633069325,2.63317131875,2.202905175C3.27050711875,1.862054345,3.86189511875,1.691127419,4.77537681875,1.613406062C4.89734891875,1.6030282979,5.12044951875,1.5972168446,5.45097301875,1.595703125L5.85446121875,1.595743894577C6.22671791875,1.5971771479,6.68964571875,1.6020817761,7.24797341875,1.610256076ZM14.79982771875,6.826656325C15.28307771875,6.826656325,15.67482771875,7.218407125,15.67482771875,7.701656325C15.67482771875,8.184905525,15.28307771875,8.576656825,14.79982771875,8.576656825C13.24900771875,8.576656825,12.51746671875,9.494524525,12.47228671875,11.737294125C12.46089871875,12.302699125,11.92420071875,12.708955125,11.37693571875,12.566425125C9.19331831875,11.997723125,8.11219311875,12.449770125,7.70053291875,13.935323125C7.57148221875,14.401022125,7.08934311875,14.673929125,6.62364391875,14.544880125C6.15794421875,14.415831125,5.88503601875,13.933692125,6.01408581875,13.467991125C6.62376641875,11.267848925,8.29169461875,10.327291525,10.72777571875,10.654863325L10.79980871875,10.665157325L10.80875271875,10.598331425C11.14802771875,8.224236025,12.46004471875,6.882129625,14.66110371875,6.828338625L14.79982771875,6.826656325ZM6.49951171875,6.300302025C7.16141791875,6.300302025,7.69951151875,6.837790525,7.69951151875,7.498672525C7.69951151875,8.160880525,7.16172121875,8.698671825,6.49951171875,8.698671825L6.41741321875,8.695900925C5.79342081875,8.653640724999999,5.29951191875,8.133288825000001,5.29951191875,7.498672525C5.29951191875,6.837790525,5.83760551875,6.300302025,6.49951171875,6.300302025Z" fill="#7C889C"/><rect x="15" y="15.373046875" width="5" height="1.75" rx="0.875" fill="#7C889C"/><rect x="18.373046875" y="13.75" width="5" height="1.75" rx="0.875" fill="#7C889C" transform="matrix(0,1,-1,0,32.123046875,-4.623046875)"/></svg>`;
function _reuseReqUploadIconMuted(){
  return REUSE_UPLOAD_ICON_MUTED_SVG;
}
function _patchReuseUploadIcons(msgs){
  if(!Array.isArray(msgs))return;
  const icon=_reuseReqUploadIconMuted();
  msgs.forEach(m=>{
    if(!m.html||!m.html.includes('ai-reuse-req-upload-ph'))return;
    m.html=m.html.replace(/<span class="ai-reuse-req-upload-ph">[\s\S]*?<\/span>/,`<span class="ai-reuse-req-upload-ph">${icon}</span>`);
  });
}
function _reuseRequirementHtml(){
  const ph=`<span class="ai-reuse-req-upload-ph">${_reuseReqUploadIconMuted()}</span>`;
  return `<div class="ai-reuse-req" id="aiReuseReq">
    <input type="file" id="aiReuseReqFileInput" class="ai-reuse-req-input" accept="image/png,image/jpeg,image/jpg,image/webp,image/gif" onchange="onReuseReqFileSelect(event)">
    <div class="ai-reuse-req-card" id="aiReuseReqCard">
      <label class="ai-reuse-req-upload is-empty" for="aiReuseReqFileInput" id="aiReuseReqUploadLabel">${ph}<img id="aiReuseReqPreviewImg" src="" alt="需求底图"></label>
      <div class="ai-reuse-req-body">
        <textarea id="aiReuseReqDesc" placeholder="上传底图或简单描述需求..."></textarea>
        <button type="button" class="ai-btn-full ai-reuse-req-submit" id="aiReuseReqConfirmBtn" disabled onclick="confirmReuseRequirement()">确定</button>
      </div>
    </div>
  </div>`;
}
function triggerReuseReqUpload(){
  const canvasInput=document.getElementById('reuseCanvasFileInput');
  if(canvasInput&&!canvasInput.disabled){canvasInput.click();return;}
  document.getElementById('aiReuseReqFileInput')?.click();
}
function _applyReuseReqFile(file){
  if(!file||!String(file.type||'').startsWith('image/'))return;
  if(!_reuseReqCtx)_reuseReqCtx={pending:true};
  if(_reuseReqCtx.uploadUrl)URL.revokeObjectURL(_reuseReqCtx.uploadUrl);
  const url=URL.createObjectURL(file);
  _reuseReqCtx.uploadUrl=url;
  _reuseReqCtx.uploadSrc=url;
  _reuseReqCtx.userUploaded=true;
  _syncReuseReqPanels();
  _syncReuseCanvasEffectDimensions();
  const reader=new FileReader();
  reader.onload=()=>{
    if(!_reuseReqCtx)return;
    if(_reuseReqCtx.uploadUrl&&String(_reuseReqCtx.uploadUrl).startsWith('blob:'))URL.revokeObjectURL(_reuseReqCtx.uploadUrl);
    _reuseReqCtx.uploadUrl='';
    _reuseReqCtx.uploadSrc=reader.result;
    _syncReuseReqPanels();
    _syncReuseCanvasEffectDimensions();
    saveDirViewState();
  };
  reader.readAsDataURL(file);
}
function _serializeReuseReqCtx(){
  if(!_reuseReqCtx)return null;
  const {uploadUrl,...rest}=_reuseReqCtx;
  const out={...rest};
  if(out.uploadSrc&&String(out.uploadSrc).startsWith('blob:'))out.uploadSrc='';
  return out;
}
function _restoreReuseReqCtx(data){
  if(!data||typeof data!=='object'){
    _reuseReqCtx=null;
    return;
  }
  _reuseReqCtx={...data};
  if(_reuseReqCtx.uploadUrl)delete _reuseReqCtx.uploadUrl;
  if(_reuseReqCtx.imgSrc)state.selectedImgSrc=_reuseReqCtx.imgSrc;
  if(_reuseReqCtx.imgId!=null)state.selectedImg=_reuseReqCtx.imgId;
  if(_reuseReqCtx.sceneDesc)state.reuseSceneDesc=_reuseReqCtx.sceneDesc;
  if(_reuseReqCtx.confirmed)state.aiCtx='solution';
}
function _inferReuseEffectLoadedFromMsgs(){
  return aiMsgs.some(m=>{
    const html=String(m.html||'');
    return html.includes('方案生成完成')||html.includes('ai-result-img');
  });
}
function _getReuseReqUploadSrc(){
  const ctxSrc=_reuseReqCtx?.uploadSrc||'';
  if(ctxSrc)return ctxSrc;
  const aiLabel=document.getElementById('aiReuseReqUploadLabel');
  const aiImg=document.getElementById('aiReuseReqPreviewImg');
  const aiSrc=aiImg?.getAttribute('src')||'';
  if(aiLabel?.classList.contains('has-image')&&aiSrc){
    if(_reuseReqCtx){
      _reuseReqCtx.uploadSrc=aiSrc;
      _reuseReqCtx.userUploaded=true;
    }
    return aiSrc;
  }
  return '';
}
function _syncReuseReqPanels(){
  const uploadSrc=_getReuseReqUploadSrc();
  const draftText=_reuseReqCtx?.draftText||_reuseReqCtx?.reqText||'';
  const aiImg=document.getElementById('aiReuseReqPreviewImg');
  const aiLabel=document.getElementById('aiReuseReqUploadLabel');
  if(aiImg&&aiLabel){
    if(uploadSrc){
      if(aiImg.getAttribute('src')!==uploadSrc)aiImg.src=uploadSrc;
      aiLabel.classList.add('has-image');
      aiLabel.classList.remove('is-empty');
    }else{
      aiImg.removeAttribute('src');
      aiLabel.classList.remove('has-image');
      aiLabel.classList.add('is-empty');
    }
  }
  const box=document.getElementById('reuseCanvasUploadPreview');
  if(box){
    const img=box.querySelector('.reuse-canvas-pending-upload-img,.reuse-canvas-req-upload-img');
    const ph=box.querySelector('.reuse-canvas-pending-upload-ph,.reuse-canvas-req-upload-ph');
    if(uploadSrc){
      if(img){
        if(img.getAttribute('src')!==uploadSrc)img.src=uploadSrc;
        img.style.display='';
      }
      if(ph)ph.style.display='none';
      box.classList.add('has-image');
    }else{
      if(img){
        img.removeAttribute('src');
        img.style.display='';
      }
      if(ph)ph.style.display='';
      box.classList.remove('has-image');
    }
  }
  const blur=document.querySelector('#reuseCanvasEffectLoad .solution-effect-blur');
  if(blur&&uploadSrc)blur.src=uploadSrc;
  const canvasDesc=document.getElementById('reuseCanvasReqDesc');
  const aiDesc=document.getElementById('aiReuseReqDesc');
  const text=_getReuseReqDescText()||draftText;
  if(text){
    if(aiDesc&&!aiDesc.value.trim())aiDesc.value=text;
    if(canvasDesc&&!canvasDesc.value.trim())canvasDesc.value=text;
  }
  _updateReuseReqConfirmState();
}
function onReuseReqFileSelect(e){
  const file=e.target.files&&e.target.files[0];
  if(file)_applyReuseReqFile(file);
}
function _getReuseReqDescText(){
  const canvas=document.getElementById('reuseCanvasReqDesc');
  const ai=document.getElementById('aiReuseReqDesc');
  return String(canvas?.value||ai?.value||'').trim();
}
function _syncReuseReqDesc(fromEl){
  const canvas=document.getElementById('reuseCanvasReqDesc');
  const ai=document.getElementById('aiReuseReqDesc');
  if(fromEl===canvas&&ai)ai.value=canvas.value;
  else if(fromEl===ai&&canvas)canvas.value=ai.value;
  if(_reuseReqCtx)_reuseReqCtx.draftText=_getReuseReqDescText();
  _updateReuseReqConfirmState();
}
function _updateReuseReqConfirmState(){
  const ready=!!(_getReuseReqDescText()||_getReuseReqUploadSrc());
  const canvasBtn=document.getElementById('reuseCanvasConfirmBtn');
  const aiBtn=document.getElementById('aiReuseReqConfirmBtn');
  if(canvasBtn){
    canvasBtn.disabled=!ready;
    canvasBtn.classList.toggle('is-ready',ready);
  }
  if(aiBtn){
    aiBtn.disabled=!ready;
    aiBtn.classList.toggle('is-ready',ready);
  }
}
function _syncReuseReqPanelState(){
  bindReuseRequirementUpload();
  bindReuseCanvasDesc();
  _syncReuseReqPanels();
}
function bindReuseCanvasDesc(){
  const canvas=document.getElementById('reuseCanvasReqDesc');
  if(canvas&&!canvas.dataset.bound){
    canvas.dataset.bound='1';
    canvas.addEventListener('input',()=>_syncReuseReqDesc(canvas));
    canvas.addEventListener('focus',onReuseCanvasInputFocus);
  }
  const ai=document.getElementById('aiReuseReqDesc');
  if(ai&&!ai.dataset.syncBound){
    ai.dataset.syncBound='1';
    ai.addEventListener('input',()=>_syncReuseReqDesc(ai));
  }
}
function bindReuseRequirementUpload(){
  const card=document.getElementById('aiReuseReqCard');
  if(!card||card.dataset.bound)return;
  card.dataset.bound='1';
  const onDrag=(active)=>card.classList.toggle('is-drag',active);
  card.addEventListener('dragenter',e=>{e.preventDefault();onDrag(true);});
  card.addEventListener('dragover',e=>{e.preventDefault();onDrag(true);});
  card.addEventListener('dragleave',e=>{e.preventDefault();onDrag(false);});
  card.addEventListener('drop',e=>{
    e.preventDefault();
    onDrag(false);
    const file=e.dataTransfer?.files?.[0];
    if(file)_applyReuseReqFile(file);
  });
}
function bindReuseCanvasUpload(){
  const box=document.getElementById('reuseCanvasUploadPreview');
  if(!box||box.dataset.bound||!box.classList.contains('reuse-canvas-pending-upload'))return;
  box.dataset.bound='1';
  const card=box.closest('.reuse-canvas-pending-card');
  const onDrag=(active)=>{
    if(card)card.classList.toggle('is-drag',active);
    box.classList.toggle('is-drag',active);
  };
  box.addEventListener('dragenter',e=>{e.preventDefault();e.stopPropagation();onDrag(true);});
  box.addEventListener('dragover',e=>{e.preventDefault();e.stopPropagation();onDrag(true);});
  box.addEventListener('dragleave',e=>{e.preventDefault();onDrag(false);});
  box.addEventListener('drop',e=>{
    e.preventDefault();
    e.stopPropagation();
    onDrag(false);
    const file=e.dataTransfer?.files?.[0];
    if(file)_applyReuseReqFile(file);
  });
}
function startReuseRequirementDialog(imgSrc){
  _clearSolutionGenTimers();
  if(solutionEffectTimer){clearTimeout(solutionEffectTimer);solutionEffectTimer=null;}
  _reuseReqCtx={...(_reuseReqCtx||{}),pending:true,imgSrc,sceneDesc:'',uploadSrc:'',uploadUrl:'',userUploaded:false};
  aiMsgs.push({role:'user',text:'复用灵感，生成方案'});
  const idx=aiMsgs.push({role:'ai',html:'<div class="ai-typing"><div class="dots"><span></span><span></span><span></span></div></div>'})-1;
  renderAI();
  aiScrollChat(true);
  const ICON=`<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="5.5" stroke="#FF6200" stroke-width="1.4"/><path d="M4.5 7h5M7 4.5V9.5" stroke="#FF6200" stroke-width="1.4" stroke-linecap="round"/></svg>`;
  const thumb=imgSrc?`<div class="ai-sec-img"><img src="${imgSrc}" alt="" loading="lazy"></div>`:'';
  let acc='';
  const appendStep=(html)=>{
    const bubble=getAiBubble(idx);
    if(!bubble)return;
    bubble.querySelector('.ai-typing')?.remove();
    const wrap=document.createElement('div');
    wrap.innerHTML=html;
    const sec=wrap.firstElementChild;
    if(sec)bubble.appendChild(sec);
    acc+=html;
    bubble.dataset.lastHtml=acc;
    aiMsgs[idx]={role:'ai',html:acc};
    aiScrollChat(true);
    saveDirViewState();
  };
  solutionGenTimers.push(_deferAi(()=>{
    appendStep(`<div class="ai-sec"><div class="ai-sec-title">${ICON}已选中参考灵感</div><div class="ai-sec-desc">在开始复用前，请先补充你的项目场景与核心需求，便于 AI 适配到正确业务语境。</div>${thumb}</div>`);
  },500));
  solutionGenTimers.push(_deferAi(()=>{
    appendStep(`<div class="ai-sec"><div class="ai-sec-title">${ICON}请上传需求原图或描述你的需求</div><div class="ai-sec-desc">可上传业务底图辅助理解场景，也可直接文字描述项目目标，确认后进入方案生成。</div>${_reuseRequirementHtml()}</div>`);
    requestAnimationFrame(()=>{
      _syncReuseReqPanelState();
      (document.getElementById('reuseCanvasReqDesc')||document.getElementById('aiReuseReqDesc'))?.focus();
    });
  },1100));
}
function _isReuseCanvasConfirmed(){
  return state.page==='generate'&&state.generateLeftView==='reuse-canvas'&&!!_reuseReqCtx?.confirmed;
}
function _solutionEffectLoadId(){
  return _isReuseCanvasConfirmed()?'reuseCanvasEffectLoad':'solutionEffectLoad';
}
function confirmReuseRequirement(){
  const text=_getReuseReqDescText();
  const uploadSrc=_getReuseReqUploadSrc();
  if(!text&&!uploadSrc){
    document.getElementById('reuseCanvasReqDesc')?.focus();
    document.getElementById('aiReuseReqDesc')?.focus();
    return;
  }
  if(!_reuseReqCtx?.pending)return;
  const canvasDesc=document.getElementById('reuseCanvasReqDesc');
  const aiDesc=document.getElementById('aiReuseReqDesc');
  if(canvasDesc)canvasDesc.value=text;
  if(aiDesc)aiDesc.value=text;
  const imgSrc=_reuseReqCtx.imgSrc||state.selectedImgSrc;
  _reuseReqCtx.pending=false;
  _reuseReqCtx.confirmed=true;
  _reuseReqCtx.reqText=text;
  _reuseReqCtx.sceneDesc=text;
  state.reuseSceneDesc=text||'复用灵感项目';
  document.getElementById('aiReuseReq')?.classList.add('is-confirmed');
  document.getElementById('aiReuseReqDesc')?.setAttribute('readonly','');
  document.getElementById('reuseCanvasReqDesc')?.setAttribute('readonly','');
  document.getElementById('aiReuseReqConfirmBtn')?.setAttribute('disabled','');
  document.getElementById('aiReuseReqFileInput')?.setAttribute('disabled','');
  document.getElementById('reuseCanvasFileInput')?.setAttribute('disabled','');
  const projectText=text||'复用灵感，生成方案';
  if(!state.currentProjectId)createProjectFromFirstMessage(projectText);
  else saveCurrentProject();
  saveDirViewState();
  state.aiCtx='solution';
  const contentEl=document.getElementById('contentArea');
  if(contentEl&&state.page==='generate'&&state.generateLeftView==='reuse-canvas'){
    renderGenerateReuseCanvas(contentEl);
  }
  startSolutionGenDialog(imgSrc,{skipUserMsg:true});
}
function _beginReuseFlow(id,opts={}){
  const pool=opts.imagePool||homeImages;
  const img=pool.find(i=>i.id===id);
  state.selectedImg=id;
  state.selectedImgSrc=img?img.src:null;
  state.solutionReturnPage=opts.returnPage??null;
  if(!opts.forceRequirement&&_hasTaobaoCoinReuseContext()&&!_isGenerateLeftPanelActive()){
    if(state.solutionReturnPage==null&&(_isGenerateContext()||state.mainTab==='generate')){
      state.solutionReturnPage='generate';
    }
    _goSolutionReusePage(state.selectedImgSrc);
    return;
  }
  if(opts.forceRequirement){
    _clearSolutionGenTimers();
    state.reuseSceneDesc=null;
    generateAiMsgs=[];
    aiMsgs=[];
    aiChatForceRebuild=true;
  }
  const fromPage=state.page;
  const prevView=state.generateLeftView||'hero';
  const prevTab=state.dirTab||0;
  const skipReq=_shouldSkipReuseRequirementFromDir(prevView);
  const isChristmasReuse=prevView==='christmas'
    ||state.homeGridRepo===CHRISTMAS_REPO
    ||!!(state.reuseSceneDesc&&String(state.reuseSceneDesc).includes('圣诞'))
    ||[aiMsgs,generateAiMsgs].some(msgs=>Array.isArray(msgs)&&msgs.some(m=>m.role==='user'&&String(m.text||'').includes('圣诞')));
  _navigateToGenerateForReuse(fromPage);
  if(prevView!=='hero')_pushGenerateLeftView(prevView,prevTab);
  else state.leftViewStack=[];
  state.generateLeftView='reuse-canvas';
  _reuseReqCtx={
    pending:!skipReq,
    confirmed:!!skipReq,
    imgSrc:state.selectedImgSrc,
    imgId:id,
    returnPage:opts.returnPage??null,
    sceneDesc:'',
    uploadSrc:'',
    uploadUrl:'',
    userUploaded:false,
    isChristmasReuse:!!isChristmasReuse
  };
  if(skipReq)_prepareAutoReuseGeneration(state.selectedImgSrc);
  saveDirViewState();
  render().then(()=>{
    if(skipReq)startSolutionGenDialog(state.selectedImgSrc,{skipUserMsg:false});
    else{
      renderAI();
      startReuseRequirementDialog(state.selectedImgSrc);
    }
  });
}
function _loadProjectsStore(){
  try{
    const raw=localStorage.getItem(PROJECTS_STORAGE_KEY);
    projects=raw?JSON.parse(raw):[];
    if(!Array.isArray(projects))projects=[];
  }catch(e){projects=[];}
  try{
    currentProjectId=localStorage.getItem(CURRENT_PROJECT_KEY)||null;
    state.currentProjectId=currentProjectId;
  }catch(e){currentProjectId=null;}
}
function _saveProjectsStore(){
  localStorage.setItem(PROJECTS_STORAGE_KEY,JSON.stringify(projects));
  if(state.currentProjectId)localStorage.setItem(CURRENT_PROJECT_KEY,state.currentProjectId);
  else localStorage.removeItem(CURRENT_PROJECT_KEY);
}
function _projectSnapshot(){
  if(state.page==='generate'||state.mainTab==='generate')generateAiMsgs=aiMsgs.slice();
  else _stashAiMsgs(_pageAiCtx(state.page));
  return {
    messages:generateAiMsgs.slice(),
    generateLeftView:state.generateLeftView||'hero',
    dirTab:state.dirTab||0,
    dirResultsMode:!!state.dirResultsMode,
    homeGridRepo:state.homeGridRepo,
    leftViewStack:(state.leftViewStack||[]).slice(),
    aiCtx:state.aiCtx,
    reuseSceneDesc:state.reuseSceneDesc||null,
    reuseReqCtx:_serializeReuseReqCtx(),
    aiChatScroll:_readAiChatScroll(),
    contentScroll:_readContentScroll()
  };
}
function _applyProjectSnapshot(snap){
  if(!snap)return;
  generateAiMsgs=Array.isArray(snap.messages)?snap.messages.slice():[];
  aiMsgs=generateAiMsgs.slice();
  state.generateLeftView=snap.generateLeftView||'hero';
  state.dirTab=snap.dirTab||0;
  state.dirResultsMode=!!snap.dirResultsMode;
  state.homeGridRepo=snap.homeGridRepo??(state.dirResultsMode?DIR_TABS[state.dirTab]?.repo:null);
  state.leftViewStack=Array.isArray(snap.leftViewStack)?snap.leftViewStack.slice():[];
  state.aiCtx=snap.aiCtx||'home';
  if(snap.reuseSceneDesc!=null)state.reuseSceneDesc=snap.reuseSceneDesc;
  _restoreReuseReqCtx(snap.reuseReqCtx);
  if(_reuseReqCtx?.confirmed&&!_reuseReqCtx.effectLoaded&&_inferReuseEffectLoadedFromMsgs()){
    _reuseReqCtx.effectLoaded=true;
  }
  if(typeof snap.aiChatScroll==='number')pendingAiChatScroll=snap.aiChatScroll;
  if(typeof snap.contentScroll==='number')pendingContentScroll=snap.contentScroll;
  aiChatForceRebuild=true;
}
function saveCurrentProject(){
  if(!state.currentProjectId)return;
  const p=projects.find(x=>x.id===state.currentProjectId);
  if(!p)return;
  Object.assign(p,_projectSnapshot(),{updatedAt:Date.now()});
  _saveProjectsStore();
}
function createProjectFromFirstMessage(text){
  const id='p_'+Date.now();
  const now=Date.now();
  const project={
    id,
    title:_projectDisplayTitle(text),
    firstMessage:text,
    createdAt:now,
    updatedAt:now,
    messages:[],
    generateLeftView:'hero',
    dirTab:0,
    dirResultsMode:false,
    homeGridRepo:null,
    leftViewStack:[],
    aiCtx:'home'
  };
  projects.unshift(project);
  state.currentProjectId=id;
  currentProjectId=id;
  generateAiMsgs=aiMsgs.slice();
  Object.assign(project,_projectSnapshot(),{updatedAt:now});
  _saveProjectsStore();
  return project;
}
function openProject(projectId){
  saveCurrentProject();
  const p=projects.find(x=>x.id===projectId);
  if(!p)return;
  state.currentProjectId=projectId;
  currentProjectId=projectId;
  _clearAiPending();
  state.mainTab='generate';
  state.page='generate';
  state.aiCtx='home';
  _applyProjectSnapshot(p);
  _syncNavTabActive('generate');
  closeChatHistory();
  saveDirViewState();
  render().then(()=>renderAI());
}
function _shouldStashAiMsgsBeforeGenerateReset(fromPage){
  if(!fromPage||fromPage==='generate')return false;
  if(fromPage==='solution')return state.mainTab!=='generate';
  if(fromPage==='project'||fromPage==='collection')return false;
  return _pageAiCtx(fromPage)!=='generate';
}
function _resetGenerateDiscoverTab(fromPage){
  saveCurrentProject();
  if(_shouldStashAiMsgsBeforeGenerateReset(fromPage)){
    _clearAiPending();
    _stashAiMsgs(_pageAiCtx(fromPage));
  }else{
    _clearAiPending();
  }
  if(_styleTransferCtx?.uploadUrl)URL.revokeObjectURL(_styleTransferCtx.uploadUrl);
  _styleTransferCtx=null;
  _beginFreshGenerateConversation();
  state.page='generate';
  state.selectedImg=null;
  state.selectedImgSrc=null;
  state.solutionMode=null;
  state.solutionReturnPage=null;
  panZoomCanvasState=null;
  const input=document.getElementById('aiInput');
  if(input)input.value='';
  sessionStorage.removeItem(DIR_VIEW_KEY);
}
function _beginFreshGenerateConversation(){
  saveCurrentProject();
  _clearAiPending();
  if(_reuseReqCtx?.uploadUrl)URL.revokeObjectURL(_reuseReqCtx.uploadUrl);
  _reuseReqCtx=null;
  _clearSolutionGenTimers();
  solutionGenCompleteStep=null;
  if(solutionEffectTimer){clearTimeout(solutionEffectTimer);solutionEffectTimer=null;}
  state.currentProjectId=null;
  currentProjectId=null;
  generateAiMsgs=[];
  aiMsgs=[];
  state.aiCtx='home';
  state.generateLeftView='hero';
  state.leftViewStack=[];
  state.dirResultsMode=false;
  state.dirTab=0;
  state.homeGridRepo=null;
  state.reuseSceneDesc=null;
  state._firstDirAutoShown=false;
  aiChatForceRebuild=true;
}
function startNewConversation(){
  _resetGenerateDiscoverTab(state.page);
  _saveProjectsStore();
  if(state.page==='generate'||state.mainTab==='generate'){
    saveDirViewState();
    render().then(()=>renderAI());
  }
}
function _chatHistoryItems(){
  const items=[{id:'__new__',title:'新对话',isNew:true}];
  projects.forEach(p=>items.push({id:p.id,title:p.title||_projectDisplayTitle(p.firstMessage),isNew:false}));
  return items;
}
function renderChatHistoryList(filter=''){
  const list=document.getElementById('chatHistoryList');
  if(!list)return;
  const q=filter.trim().toLowerCase();
  const items=_chatHistoryItems().filter(it=>it.isNew||!q||it.title.toLowerCase().includes(q));
  list.innerHTML=items.map(it=>{
    const active=it.isNew?!state.currentProjectId:state.currentProjectId===it.id;
    return `<button type="button" class="chat-history-item${active?' is-active':''}" onclick="${it.isNew?'startNewConversation();closeChatHistory();':'openProject(\''+it.id+'\');closeChatHistory();'}">${it.title}</button>`;
  }).join('');
}
function toggleChatHistory(){
  const pop=document.getElementById('chatHistoryPopover');
  if(!pop)return;
  state.chatHistoryOpen=!state.chatHistoryOpen;
  pop.hidden=!state.chatHistoryOpen;
  if(state.chatHistoryOpen){
    renderChatHistoryList(document.getElementById('chatHistorySearch')?.value||'');
    setTimeout(()=>document.addEventListener('click',_chatHistoryOutsideClick,{once:true}),0);
  }
}
function closeChatHistory(){
  state.chatHistoryOpen=false;
  const pop=document.getElementById('chatHistoryPopover');
  if(pop)pop.hidden=true;
}
function _chatHistoryOutsideClick(e){
  if(e.target.closest('#chatHistoryPopover')||e.target.closest('#aiChatHistoryBtn')||e.target.closest('.generate-panel-history'))return;
  closeChatHistory();
}
function filterChatHistory(v){renderChatHistoryList(v);}
function _syncChatHead(){
  const head=document.getElementById('aiChatHead');
  const titleEl=document.getElementById('aiChatHeadTitle');
  const histBtn=document.getElementById('aiChatHistoryBtn');
  if(!head)return;
  const show=state.page==='generate'&&aiMsgs.length>0;
  head.hidden=!show;
  if(histBtn&&typeof v3Icon==='function'&&!histBtn.dataset.bound){
    histBtn.innerHTML=v3Icon('time','#11192D');
    histBtn.dataset.bound='1';
  }
  if(titleEl){
    const p=state.currentProjectId?projects.find(x=>x.id===state.currentProjectId):null;
    titleEl.textContent=p?p.title:'新对话';
  }
}
function _projectUpdatedLabel(ts){
  const d=new Date(ts||Date.now());
  const y=d.getFullYear();
  const m=String(d.getMonth()+1).padStart(2,'0');
  const day=String(d.getDate()).padStart(2,'0');
  return `更新于 ${y}.${m}.${day}`;
}
function _projectCoverSrc(p){
  const ctx=p.reuseReqCtx;
  if(ctx?.uploadSrc)return ctx.uploadSrc;
  if(ctx?.imgSrc)return ctx.imgSrc;
  const msgs=Array.isArray(p.messages)?p.messages:[];
  for(let i=msgs.length-1;i>=0;i--){
    const html=String(msgs[i].html||'');
    const re=/<img[^>]+src="([^"]+)"/gi;
    let m;
    while((m=re.exec(html))){
      const src=m[1];
      if(src&&!/expert-avatar|avatar\.png/i.test(src))return src;
    }
  }
  const imgs=homeImages?.length?homeImages:_buildHomeImages();
  if(!imgs.length)return '';
  let h=0;
  const seed=p.id||p.title||'';
  for(let i=0;i<seed.length;i++)h=(h*31+seed.charCodeAt(i))>>>0;
  return imgs[h%imgs.length].src;
}
function _projectPageHeadHtml(){
  const adjustIcon=typeof v3Icon==='function'?v3Icon('adjustment','#11192D'):'';
  return `<div class="project-page-head">
    <h1 class="project-page-title">项目</h1>
    <button type="button" class="project-page-adjust" aria-label="筛选">${adjustIcon}</button>
  </div>`;
}
function _projectNewTileHtml(){
  const addIcon=typeof v3Icon==='function'?v3Icon('add','#11192D'):'+';
  return `<button type="button" class="project-tile project-tile--new" onclick="openNewProjectFromPage()">
    <div class="project-tile-cover project-tile-cover--new" aria-hidden="true">${addIcon}</div>
    <div class="project-tile-info"><span class="project-tile-title">新建项目</span></div>
  </button>`;
}
function _projectTileHtml(p){
  const rawTitle=String(p.title||p.firstMessage||'').trim()||'新对话';
  const title=_escHtml(rawTitle);
  const meta=_projectUpdatedLabel(p.updatedAt||p.createdAt);
  const cover=_projectCoverSrc(p);
  const coverHtml=cover
    ?`<img class="project-tile-img" src="${cover}" alt="" loading="lazy">`
    :'';
  return `<button type="button" class="project-tile" onclick="openProject('${p.id}')">
    <div class="project-tile-cover${cover?'':' is-empty'}">${coverHtml}</div>
    <div class="project-tile-info">
      <span class="project-tile-title">${title}</span>
      <span class="project-tile-meta">${meta}</span>
    </div>
  </button>`;
}
function openNewProjectFromPage(){
  switchTab('generate');
}
function renderProject(el){
  el.className='content content--project';
  el.innerHTML=`<div class="project-page">
    ${_projectPageHeadHtml()}
    <div class="project-grid">${_projectNewTileHtml()}${projects.map(_projectTileHtml).join('')}</div>
  </div>`;
}
function renderCollection(el){
  el.className='content content--collection';
  el.innerHTML=`<div class="collection-page"><div class="collection-page-title">收藏</div><div class="collection-empty">收藏功能开发中...</div></div>`;
}
function _generateLeftCloseBtnHtml(cls='generate-left-close'){
  if(!_shouldShowGenerateLeftClose())return '';
  return `<button type="button" class="${cls}" onclick="closeGenerateLeftPanel()" aria-label="关闭"><svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>`;
}
function _shouldShowGenerateLeftClose(){
  return !!(state.leftViewStack&&state.leftViewStack.length);
}
function _pushGenerateLeftView(view,dirTab=0){
  if(view==='hero')return;
  state.leftViewStack=state.leftViewStack||[];
  state.leftViewStack.push({view,dirTab:dirTab||0});
}
function _generateLeftHeadHtml(title){
  return `<div class="generate-left-head"><span class="generate-left-head-title">${title}</span>${_generateLeftCloseBtnHtml()}</div>`;
}
async function closeGenerateLeftPanel(){
  if(state.generateLeftView==='reuse-canvas'){
    if(_reuseReqCtx?.uploadUrl)URL.revokeObjectURL(_reuseReqCtx.uploadUrl);
    const keepCtx=!!_reuseReqCtx?.confirmed&&(_reuseReqCtx.effectLoaded||_isSolutionGenCompleteInChat());
    if(!keepCtx)_reuseReqCtx=null;
    _clearSolutionGenTimers();
    solutionGenCompleteStep=null;
    if(solutionEffectTimer){clearTimeout(solutionEffectTimer);solutionEffectTimer=null;}
  }
  if(state.leftViewStack&&state.leftViewStack.length){
    const prev=state.leftViewStack.pop();
    return setGenerateLeftPanel(prev.view,prev.dirTab||0,{pushStack:false});
  }
  state.leftViewStack=[];
  return setGenerateLeftPanel('hero',0,{pushStack:false});
}
function openDetailOverlay(id){
  const img=homeImages.find(i=>i.id===id);
  if(!img)return;
  const idx=homeImages.findIndex(i=>i.id===id);
  _detailThumbWheelAccum=0;
  _detailThumbWheelCooldown=0;
  state.detailOverlay={
    images:homeImages.slice(),
    index:Math.max(0,idx),
    returnPage:state.page,
    returnLeftView:state.generateLeftView,
    returnDirTab:state.dirTab||0
  };
  renderDetailOverlay();
}
function closeDetailOverlay(){
  state.detailOverlay=null;
  _detailThumbWheelAccum=0;
  _detailThumbWheelCooldown=0;
  const root=document.getElementById('detailOverlay');
  if(root){root.hidden=true;root.innerHTML='';}
  document.body.style.overflow='';
}
function _initDetailOverlayDismiss(){
  const root=document.getElementById('detailOverlay');
  if(!root||root.dataset.dismissBound)return;
  root.dataset.dismissBound='1';
  root.addEventListener('click',e=>{
    if(e.target!==root)return;
    closeDetailOverlay();
  });
}
function _syncDetailMediaLayout(){
  const media=document.querySelector('.detail-overlay-col--media');
  const card=document.querySelector('.detail-overlay-card');
  if(!media||!card||!state.detailOverlay)return;
  const h=media.clientHeight;
  if(h>0)card.style.setProperty('--detail-media-h',`${h}px`);
}
function _syncDetailHeroAlign(){
  const hero=document.querySelector('.detail-overlay-hero');
  const heroImg=document.getElementById('detailOverlayHeroImg');
  if(!hero||!heroImg||!heroImg.naturalWidth)return;
  hero.classList.toggle('is-landscape',heroImg.naturalWidth>heroImg.naturalHeight);
}
function _bindDetailHeroLayoutSync(){
  const heroImg=document.getElementById('detailOverlayHeroImg');
  if(!heroImg)return;
  const sync=()=>requestAnimationFrame(()=>{
    _syncDetailMediaLayout();
    _syncDetailHeroAlign();
  });
  heroImg.addEventListener('load',sync);
  sync();
}
let _detailMediaLayoutBound=false;
function _initDetailMediaLayout(){
  if(_detailMediaLayoutBound)return;
  _detailMediaLayoutBound=true;
  window.addEventListener('resize',()=>{
    if(state.detailOverlay)_syncDetailMediaLayout();
  });
}
function _onDetailThumbWheel(e){
  e.preventDefault();
  e.stopPropagation();
  const o=state.detailOverlay;
  if(!o||!o.images.length)return;
  const now=Date.now();
  if(now<_detailThumbWheelCooldown)return;
  _detailThumbWheelAccum+=e.deltaY;
  if(Math.abs(_detailThumbWheelAccum)<48)return;
  const delta=_detailThumbWheelAccum>0?1:-1;
  _detailThumbWheelAccum=0;
  const next=Math.max(0,Math.min(o.index+delta,o.images.length-1));
  if(next===o.index)return;
  _detailThumbWheelCooldown=now+140;
  _updateDetailOverlaySlide(next);
}
function _updateDetailOverlaySlide(i){
  const o=state.detailOverlay;
  if(!o||!o.images.length)return;
  const idx=Math.max(0,Math.min(i,o.images.length-1));
  if(idx===o.index)return;
  o.index=idx;
  const img=o.images[idx];
  state.selectedImg=img.id;
  state.selectedImgSrc=img.src;
  const heroImg=document.getElementById('detailOverlayHeroImg');
  if(heroImg&&heroImg.src!==img.src){
    heroImg.classList.add('is-switching');
    const done=()=>{
      heroImg.classList.remove('is-switching');
      heroImg.onload=null;
    };
    heroImg.onload=()=>{
      done();
      _syncDetailMediaLayout();
      _syncDetailHeroAlign();
    };
    heroImg.src=img.src;
    if(heroImg.complete){
      done();
      _syncDetailHeroAlign();
    }
  }
  const strip=document.getElementById('detailOverlayThumbsScroll');
  if(strip){
    strip.querySelectorAll('.detail-overlay-thumb').forEach((btn,n)=>{
      btn.classList.toggle('is-active',n===idx);
    });
  }
  const col=document.querySelector('.detail-overlay-col--thumbs');
  if(col)col.classList.toggle('is-first-active',idx===0);
  _updateDetailOverlayRec(idx);
  requestAnimationFrame(()=>{
    _scrollDetailThumbIntoView(true);
    _syncDetailThumbFade();
  });
}
function _getDetailThumbPaddingTop(strip){
  const col=strip?.closest('.detail-overlay-col--thumbs');
  return col?.classList.contains('is-first-active')?20:0;
}
function _scrollDetailThumbIntoView(smooth){
  const strip=document.getElementById('detailOverlayThumbsScroll');
  const thumbs=[...strip?.querySelectorAll('.detail-overlay-thumb')||[]];
  const active=strip?.querySelector('.detail-overlay-thumb.is-active');
  if(!strip||!active||!thumbs.length)return;
  const idx=thumbs.indexOf(active);
  const MAX_SLOT=7;
  const pad=_getDetailThumbPaddingTop(strip);
  let target=0;
  if(idx>=MAX_SLOT-1){
    const anchor=thumbs[idx-(MAX_SLOT-1)];
    target=Math.max(0,anchor.offsetTop-pad);
  }
  const maxScroll=Math.max(0,strip.scrollHeight-strip.clientHeight);
  target=Math.min(target,maxScroll);
  if(Math.abs(strip.scrollTop-target)<2)return;
  strip.scrollTo({top:target,behavior:smooth?'smooth':'auto'});
}
function _detailOverlaySimilarSrcs(idx){
  const i=typeof idx==='number'?idx:(state.detailOverlay?.index||0);
  const series=_buildRepoSrcs('detail-series');
  const similar=_buildRepoSrcs('detail-similar');
  if(series.length>=3){
    const n=series.length;
    return [0,1,2].map(k=>series[(i+k+1)%n]);
  }
  const pool=state.detailOverlay?.images||homeImages;
  if(pool.length>=4){
    return [1,2,3].map(k=>pool[(i+k)%pool.length].src);
  }
  const mix=[...similar,...pool.map(img=>img.src)].filter(Boolean);
  if(!mix.length)return [];
  const n=mix.length;
  return [0,1,2].map(k=>mix[(i+k)%n]);
}
function _detailOverlaySimilarHtml(idx){
  return _detailOverlaySimilarSrcs(idx).map((src,i)=>{
    const h=i===0?' detail-overlay-rec-item--h260':' detail-overlay-rec-item--h367';
    const r=i===0?' detail-overlay-rec-item--tl':i===2?' detail-overlay-rec-item--tr':'';
    return `<div class="detail-overlay-rec-item${h}${r}"><img src="${src}" alt="" loading="lazy"></div>`;
  }).join('');
}
function _updateDetailOverlayRec(idx){
  const grid=document.getElementById('detailOverlayRecGrid');
  if(grid)grid.innerHTML=_detailOverlaySimilarHtml(idx);
}
function _bindDetailOverlayThumbWheel(){
  const col=document.querySelector('.detail-overlay-col--thumbs');
  const strip=document.getElementById('detailOverlayThumbsScroll');
  if(!col)return;
  if(!col.dataset.wheelBound){
    col.dataset.wheelBound='1';
    col.addEventListener('wheel',_onDetailThumbWheel,{passive:false});
  }
  if(strip)strip.onscroll=()=>_syncDetailThumbFade();
}
function _syncDetailThumbFade(){
  const strip=document.getElementById('detailOverlayThumbsScroll');
  const col=document.querySelector('.detail-overlay-col--thumbs');
  if(!strip||!col)return;
  const canScroll=strip.scrollHeight>strip.clientHeight+1;
  col.classList.toggle('has-scroll-top',canScroll&&strip.scrollTop>2);
  col.classList.toggle('has-scroll-bottom',canScroll&&strip.scrollTop+strip.clientHeight<strip.scrollHeight-2);
}
function renderDetailOverlay(){
  const o=state.detailOverlay;
  const root=document.getElementById('detailOverlay');
  if(!root||!o||!o.images.length)return;
  const img=o.images[o.index];
  state.selectedImg=img.id;
  state.selectedImgSrc=img.src;
  root.hidden=false;
  document.body.style.overflow='hidden';
  const thumbs=o.images.map((t,i)=>`<button type="button" class="detail-overlay-thumb${i===o.index?' is-active':''}" onclick="setDetailOverlayIndex(${i})"><img src="${t.src}" alt="" loading="lazy"></button>`).join('');
  const similarHtml=_detailOverlaySimilarHtml(o.index);
  const heartIcon=`<img src="https://gw.alicdn.com/imgextra/i3/O1CN0161hkgK1TmhbRFLr6j_!!6000000002425-55-tps-20-20.svg" alt="" width="20" height="20" aria-hidden="true">`;
  const starIcon=`<img src="https://gw.alicdn.com/imgextra/i4/O1CN01ji4HZT1UW2oUc2qco_!!6000000002524-55-tps-20-20.svg" alt="" width="20" height="20" aria-hidden="true">`;
  const searchIcon=`<img src="https://gw.alicdn.com/imgextra/i3/O1CN01sgakhg1x3IocpqqGj_!!6000000006387-55-tps-20-20.svg" alt="" width="20" height="20" aria-hidden="true">`;
  root.innerHTML=`
    <div class="detail-overlay-card" role="dialog" aria-modal="true">
      <div class="detail-overlay-body">
        <div class="detail-overlay-col detail-overlay-col--media">
          <div class="detail-overlay-media-scroll">
            <div class="detail-overlay-hero"><img id="detailOverlayHeroImg" src="${img.src}" alt="海报设计图"></div>
            <div class="detail-overlay-rec">
              <div class="detail-overlay-rec-tabs">
                <span class="detail-overlay-rec-tab is-active">同系列灵感 · 20</span>
                <span class="detail-overlay-rec-tab">相似灵感 · 20</span>
              </div>
              <div class="detail-overlay-rec-grid" id="detailOverlayRecGrid">${similarHtml}</div>
            </div>
          </div>
        </div>
        <aside class="detail-overlay-col detail-overlay-col--info">
          <div class="detail-overlay-info-inner">
            <div class="detail-overlay-side-head">
              <div class="detail-overlay-side-stats">
                <button type="button" class="detail-overlay-stat" aria-label="点赞">${heartIcon}<span>120</span></button>
                <button type="button" class="detail-overlay-stat" aria-label="收藏">${starIcon}<span>120</span></button>
                <button type="button" class="detail-overlay-stat" aria-label="搜索">${searchIcon}</button>
              </div>
              <button type="button" class="detail-overlay-close" onclick="closeDetailOverlay()" aria-label="关闭"><svg width="20" height="20" viewBox="0 0 16 16" fill="none"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>
            </div>
            <div class="detail-overlay-info">
              <div class="detail-overlay-meta">
                <div class="detail-overlay-info-title">海报设计图</div>
                <div class="detail-overlay-info-source">来自 PINTEREST</div>
                <div class="detail-overlay-tags">
                  <span class="detail-tag">海报设计</span>
                  <span class="detail-tag">日系插画</span>
                </div>
              </div>
              <div class="detail-overlay-analysis-block">
                <div class="detail-overlay-analysis-label">👍 好在哪儿</div>
                <p class="detail-overlay-analysis-text">用极简构图和像素风，把地域感、品牌感和情绪氛围控制得刚刚好。</p>
              </div>
              <div class="detail-overlay-analysis-block">
                <div class="detail-overlay-analysis-label">📋 如何抄袭</div>
                <p class="detail-overlay-analysis-text">先抄「画面骨架」，再抄「情绪方法」和色彩逻辑、排版气质，转译成自己的业务。</p>
              </div>
            </div>
            <button type="button" class="detail-overlay-reuse-btn" onclick="reuseFromDetailOverlay()">复用灵感 生成方案</button>
          </div>
        </aside>
        <div class="detail-overlay-col detail-overlay-col--thumbs${o.index===0?' is-first-active':''}">
          <div class="detail-overlay-thumbs-fade detail-overlay-thumbs-fade--top" aria-hidden="true"></div>
          <div class="detail-overlay-thumbs-scroll" id="detailOverlayThumbsScroll">${thumbs}</div>
          <div class="detail-overlay-thumbs-fade detail-overlay-thumbs-fade--bottom" aria-hidden="true"></div>
        </div>
      </div>
    </div>`;
  _bindDetailOverlayThumbWheel();
  _syncDetailMediaLayout();
  _bindDetailHeroLayoutSync();
  requestAnimationFrame(()=>{
    _scrollDetailThumbIntoView();
    _syncDetailThumbFade();
    _syncDetailMediaLayout();
  });
}
function setDetailOverlayIndex(i){
  if(!state.detailOverlay)return;
  _updateDetailOverlaySlide(i);
}
function reuseFromDetailOverlay(){
  const id=state.selectedImg;
  closeDetailOverlay();
  _beginReuseFlow(id,{returnPage:state.mainTab==='generate'?'generate':null});
}
function goReuseFromStream(id){
  _beginReuseFlow(id,{returnPage:'generate'});
}
let pendingAiChatScroll=null;
let pendingContentScroll=null;
function _readContentScroll(){
  const el=document.getElementById('contentArea');
  return el?el.scrollTop:0;
}
function _applyContentScroll(top){
  const el=document.getElementById('contentArea');
  if(!el||top==null)return;
  const apply=()=>{el.scrollTop=top;};
  apply();
  requestAnimationFrame(()=>{
    apply();
    setTimeout(apply,50);
    setTimeout(apply,200);
  });
}
function _readAiChatScroll(){
  const el=document.getElementById('aiChat');
  return el?el.scrollTop:0;
}
function _applyAiChatScroll(top){
  const el=document.getElementById('aiChat');
  if(!el||top==null)return;
  const apply=()=>{el.scrollTop=top;};
  apply();
  requestAnimationFrame(()=>{
    apply();
    setTimeout(apply,50);
    setTimeout(apply,200);
  });
}
let aiMsgs=[];
let homeAiMsgs=[];
let detailAiMsgs=[];
let generateAiMsgs=[];
let detailUsedHints=new Set();
let aiTypeTimer=null;
let aiSessionId=0;
let aiChatForceRebuild=false;
function _pageAiCtx(page){
  if(page==='generate')return 'generate';
  return (page==='detail'||page==='detail-results'||page==='editor-detail')?'detail':'home';
}
function _clearAiPending(){
  aiSessionId++;
  if(aiTypeTimer){clearTimeout(aiTypeTimer);aiTypeTimer=null;}
}
function _deferAi(fn,delay=0){
  const sid=aiSessionId;
  return setTimeout(()=>{if(sid!==aiSessionId)return;fn();},delay);
}
function _stashAiMsgs(ctx){
  const copy=aiMsgs.slice();
  if(ctx==='detail')detailAiMsgs=copy;
  else if(ctx==='generate')generateAiMsgs=copy;
  else homeAiMsgs=[];
}
function _restoreAiMsgs(ctx){
  if(ctx==='detail')aiMsgs=detailAiMsgs.slice();
  else if(ctx==='generate')aiMsgs=generateAiMsgs.slice();
  else aiMsgs=[];
}
function _switchAiMsgs(fromPage,toPage){
  const fromCtx=_pageAiCtx(fromPage);
  const toCtx=_pageAiCtx(toPage);
  if(fromCtx===toCtx)return;
  _clearAiPending();
  _stashAiMsgs(fromCtx);
  _restoreAiMsgs(toCtx);
  aiChatForceRebuild=true;
}
function clearAllAiChat(){
  _clearAiPending();
  aiMsgs=[];
  homeAiMsgs=[];
  detailAiMsgs=[];
  generateAiMsgs=[];
  detailUsedHints.clear();
  detailDialogImg=null;
  state.aiCtx='home';
  state.generateLeftView='hero';
  aiChatForceRebuild=true;
  sessionStorage.removeItem(DIR_VIEW_KEY);
  const input=document.getElementById('aiInput');
  if(input)input.value='';
  renderAI();
  _syncAiHints();
}
function saveDirViewState(){
  if(state.currentProjectId)saveCurrentProject();
  if(state.dirResultsMode||state.page==='solution'||aiMsgs.length>0||homeAiMsgs.length||detailAiMsgs.length){
    _stashAiMsgs(_pageAiCtx(state.page));
    sessionStorage.setItem(DIR_VIEW_KEY,JSON.stringify({
      dirResultsMode:!!state.dirResultsMode,
      dirTab:state.dirTab||0,
      generateLeftView:state.generateLeftView||'hero',
      leftViewStack:(state.leftViewStack||[]).slice(),
      homeGridRepo:state.homeGridRepo,
      homeAiMsgs:[],
      detailAiMsgs,
      generateAiMsgs,
      reuseSceneDesc:state.reuseSceneDesc||null,
      reuseReqCtx:_serializeReuseReqCtx(),
      detailUsedHints:[...detailUsedHints],
      activePage:state.page,
      aiChatScroll:_readAiChatScroll(),
      contentScroll:_readContentScroll()
    }));
  }else{
    sessionStorage.removeItem(DIR_VIEW_KEY);
  }
}
function restoreDirViewState(){
  try{
    const raw=sessionStorage.getItem(DIR_VIEW_KEY);
    if(!raw)return;
    const data=JSON.parse(raw);
    homeAiMsgs=[];
    if(Array.isArray(data.detailAiMsgs))detailAiMsgs=data.detailAiMsgs;
    if(Array.isArray(data.generateAiMsgs))generateAiMsgs=data.generateAiMsgs;
    if(Array.isArray(data.detailUsedHints))detailUsedHints=new Set(data.detailUsedHints);
    const activePage=data.activePage||'home';
    const ctx=_pageAiCtx(activePage);
    if(ctx==='detail')aiMsgs=detailAiMsgs.slice();
    else if(ctx==='generate')aiMsgs=generateAiMsgs.slice();
    else aiMsgs=[];
    if(data.reuseSceneDesc!=null)state.reuseSceneDesc=data.reuseSceneDesc;
    _restoreReuseReqCtx(data.reuseReqCtx);
    if(_reuseReqCtx?.confirmed&&!_reuseReqCtx.effectLoaded&&_inferReuseEffectLoadedFromMsgs()){
      _reuseReqCtx.effectLoaded=true;
    }
    if(aiMsgs.length){
      const hasSolutionMsg=aiMsgs.some(m=>m.role==='user'&&(m.text==='复用灵感，生成互动方案'||m.text==='复用灵感，生成方案'));
      if(hasSolutionMsg&&!data.dirResultsMode)state.aiCtx='solution';
    }
    if(typeof data.aiChatScroll==='number')pendingAiChatScroll=data.aiChatScroll;
    const leftView=data.generateLeftView||(data.dirResultsMode?'dir':'hero');
    if(leftView==='hero')return;
    state.generateLeftView=leftView;
    state.leftViewStack=Array.isArray(data.leftViewStack)?data.leftViewStack.slice():[];
    state.dirTab=data.dirTab||0;
    state.homeGridRepo=data.homeGridRepo??DIR_TABS[state.dirTab]?.repo??null;
    state.dirResultsMode=leftView==='dir';
    if(typeof data.contentScroll==='number')pendingContentScroll=data.contentScroll;
    if(activePage==='generate'){
      state.page='generate';
      state.mainTab='generate';
      return;
    }
    if(leftView!=='dir')return;
    state.page='home';
    state.aiCtx='home';
    aiMsgs=[];
  }catch(e){sessionStorage.removeItem(DIR_VIEW_KEY);}
}
function _patchAllMsgsAssetUrls(){
  _patchMsgsAssetUrls(homeAiMsgs);
  _patchMsgsAssetUrls(detailAiMsgs);
  _patchMsgsAssetUrls(generateAiMsgs);
  _patchMsgsAssetUrls(aiMsgs);
  _patchReuseUploadIcons(homeAiMsgs);
  _patchReuseUploadIcons(detailAiMsgs);
  _patchReuseUploadIcons(generateAiMsgs);
  _patchReuseUploadIcons(aiMsgs);
}
// ═══════════════════════════════════════
// 3. 页面渲染
// ═══════════════════════════════════════
async function render(){
  const preserveReuseGen=_isActiveReuseCanvasGen();
  if(solutionEffectTimer&&!preserveReuseGen){
    clearTimeout(solutionEffectTimer);
    solutionEffectTimer=null;
  }
  if(state.page!=='solution'){
    if(!preserveReuseGen){
      _clearSolutionGenTimers();
      solutionGenCompleteStep=null;
    }
    if(_styleTransferCtx?.uploadUrl)URL.revokeObjectURL(_styleTransferCtx.uploadUrl);
    state.solutionMode=null;
    state.solutionReturnPage=null;
    _styleTransferCtx=null;
  }
  panZoomCanvasState=null;
  const el=document.getElementById('contentArea');
  el.classList.toggle('content--solution',state.page==='solution');
  el.classList.toggle('content--detail',state.page==='detail');
  el.classList.toggle('content--detail-results',state.page==='detail-results');
  el.classList.toggle('content--generate',state.page==='generate');
  el.classList.toggle('content--project',state.page==='project');
  el.classList.toggle('content--collection',state.page==='collection');
  const genLeft=state.page==='generate'&&state.generateLeftView!=='hero';
  el.classList.toggle('content--dir-results',!!state.dirResultsMode||genLeft&&(state.generateLeftView==='dir'||state.generateLeftView==='christmas'));
  el.classList.toggle('content--generate-panel',genLeft&&state.generateLeftView!=='dir'&&state.generateLeftView!=='reuse-canvas'&&state.generateLeftView!=='christmas');
  el.classList.toggle('content--reuse-canvas',state.page==='generate'&&state.generateLeftView==='reuse-canvas');
  el.innerHTML='';
  const needManifest=state.page==='home'||state.page==='detail'||state.page==='detail-results'||(state.page==='generate'&&(state.generateLeftView==='dir'||state.generateLeftView==='christmas'));
  if(needManifest)await reloadManifest();
  switch(state.page){
    case 'home':renderHome(el);break;
    case 'results':renderResults(el);break;
    case 'solution':renderSolution(el);break;
    case 'editor-home':renderEditor(el,'home');break;
    case 'detail':renderDetail(el);break;
    case 'detail-results':renderDetailResults(el);break;
    case 'editor-detail':renderEditor(el,'detail');break;
    case 'generate':renderGenerate(el);break;
    case 'project':renderProject(el);break;
    case 'collection':renderCollection(el);break;
    default:renderHome(el);
  }
  if(pendingContentScroll!==null){
    const top=pendingContentScroll;
    pendingContentScroll=null;
    _applyContentScroll(top);
  }else{
    el.scrollTop=0;
  }
  _initImgGrids(el);
  requestAnimationFrame(()=>{_initImgGrids(el);});
  _syncHomeAiLayout();
}
function _initImgGrids(root){
  (root||document).querySelectorAll('.img-grid').forEach(initMasonry);
}
function bindStickyFilter(scope){
  const scrollRoot=document.getElementById('contentArea');
  if(!scrollRoot)return;
  const root=scope||scrollRoot;
  root.querySelectorAll('.filter-row').forEach(row=>{
    if(row.closest('.dir-results-sticky'))return;
    if(row.dataset.stickyBound)return;
    row.dataset.stickyBound='1';
    _watchSticky(row,row,scrollRoot);
  });
  root.querySelectorAll('.dir-results-sticky,.detail-results-sticky').forEach(block=>{
    if(block.dataset.stickyBound)return;
    block.dataset.stickyBound='1';
    const filterRow=block.querySelector('.filter-row,.detail-results-toolbar');
    if(filterRow)_watchSticky(block,filterRow,scrollRoot);
  });
}
function _watchSticky(stickyEl,filterRow,scrollRoot){
  const sentinel=document.createElement('div');
  sentinel.className='sticky-sentinel';
  sentinel.setAttribute('aria-hidden','true');
  stickyEl.parentNode.insertBefore(sentinel,stickyEl);
  const io=new IntersectionObserver(([entry])=>{
    const stuck=!entry.isIntersecting;
    if(filterRow===stickyEl)filterRow.classList.toggle('is-stuck',stuck);
    else stickyEl.classList.toggle('is-stuck',stuck);
  },{root:scrollRoot,threshold:0});
  io.observe(sentinel);
}
function _masonryCols(grid){
  const n=parseInt(grid?.dataset?.cols||'',10);
  if(n>0)return n;
  const { masonryBreakpoint, masonryColsLg, masonryColsSm } = INSPIRE_V3.home;
  return window.innerWidth >= masonryBreakpoint ? masonryColsLg : masonryColsSm;
}
function _homeGridGap(){ return INSPIRE_V3.home.gridGap; }
function _homeInspirationCountHtml(){
  const count=INSPIRE_V3.copy.inspirationCount||'215,356';
  const label=INSPIRE_V3.copy.inspirationCountLabel||'灵感';
  return `<div class="home-inspiration-count" aria-label="灵感总数"><span class="home-inspiration-count-num">${count}</span><span class="home-inspiration-count-label">${label}</span></div>`;
}
function _homeFilterRowHtml(catPillsHtml){
  const ph=INSPIRE_V3.copy.searchPlaceholder;
  const searchHtml=`<div class="search-wrap">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
      <input type="text" placeholder="${ph}" id="searchInput">
    </div>`;
  return `<div class="filter-row filter-row--home">
    <div class="cat-bar">${catPillsHtml}</div>
    ${searchHtml}
  </div>`;
}
function _layoutDetailResultsGrid(grid){
  const gap=10;
  const cols=5;
  const w=grid.clientWidth;
  if(!w)return;
  const totalGap=gap*(cols-1);
  const baseColW=Math.floor((w-totalGap)/cols);
  let remainder=(w-totalGap)-baseColW*cols;
  const colWidths=new Array(cols).fill(baseColW);
  for(let i=0;i<cols&&remainder>0;i++,remainder--)colWidths[i]++;
  const colLefts=[0];
  for(let i=1;i<cols;i++)colLefts[i]=colLefts[i-1]+colWidths[i-1]+gap;
  const hero=grid.querySelector('.detail-results-hero');
  const cards=[...grid.querySelectorAll('.img-card:not(.detail-results-hero)')];
  if(hero){
    hero.style.width=(colWidths[0]+gap+colWidths[1])+'px';
    hero.style.left='0px';
    hero.style.top='0px';
  }
  const sideCols=[2,3,4];
  const sideHeights=[0,0,0];
  cards.forEach(c=>{
    const minIdx=sideHeights.indexOf(Math.min(...sideHeights));
    const col=sideCols[minIdx];
    c.style.width=colWidths[col]+'px';
    c.style.left=colLefts[col]+'px';
    c.style.top=sideHeights[minIdx]+'px';
    sideHeights[minIdx]+=c.offsetHeight+gap;
  });
  const heroH=hero?hero.offsetHeight:0;
  const sideH=sideHeights.length?Math.max(...sideHeights,0):0;
  grid.style.height=(Math.max(heroH,sideH)||0)+'px';
  grid.classList.add('layouted');
}
function _masonryColWidths(w,cols,gap){
  const totalGap=gap*(cols-1);
  const baseColW=Math.floor((w-totalGap)/cols);
  let remainder=(w-totalGap)-baseColW*cols;
  const colWidths=new Array(cols).fill(baseColW);
  for(let i=0;i<cols&&remainder>0;i++,remainder--)colWidths[i]++;
  return colWidths;
}
function _homeGridForFilterRow(row){
  if(row.nextElementSibling?.classList?.contains('img-grid--home'))return row.nextElementSibling;
  const nextBlock=row.parentElement?.nextElementSibling;
  if(nextBlock?.classList?.contains('img-grid--home'))return nextBlock;
  if(nextBlock?.classList?.contains('christmas-gallery-grid-wrap')||nextBlock?.classList?.contains('generate-gallery-grid-wrap')){
    return nextBlock.querySelector('.img-grid--home');
  }
  return row.parentElement?.querySelector('.img-grid--home')||null;
}
function _syncHomeFilterGrid(scope){
  const root=scope||document.getElementById('contentArea');
  if(!root)return;
  root.querySelectorAll('.filter-row--home').forEach(row=>{
    const grid=_homeGridForFilterRow(row);
    if(!grid)return;
    const cols=_masonryCols(grid);
    const gap=_homeGridGap();
    const w=grid.clientWidth;
    if(!w)return;
    const colWidths=_masonryColWidths(w,cols,gap);
    row.style.gridTemplateColumns='';
    const searchWrap=row.querySelector('.search-wrap');
    if(searchWrap)searchWrap.style.width=colWidths[cols-1]+'px';
  });
}
function _layoutMasonryGrid(grid){
  if(grid.classList.contains('detail-results-grid'))return _layoutDetailResultsGrid(grid);
  const isHome=grid.classList.contains('img-grid--home');
  const gap=isHome?_homeGridGap():10;
  const cols=_masonryCols(grid);
  const w=grid.clientWidth;
  if(!w)return;
  const colWidths=_masonryColWidths(w,cols,gap);
  const colLefts=[0];
  for(let i=1;i<cols;i++)colLefts[i]=colLefts[i-1]+colWidths[i-1]+gap;
  const heights=new Array(cols).fill(0);
  const firstInCol=new Array(cols).fill(true);
  grid.querySelectorAll('.img-card').forEach(c=>{
    const minCol=heights.indexOf(Math.min(...heights));
    c.style.width=colWidths[minCol]+'px';
    c.style.left=colLefts[minCol]+'px';
    c.style.top=heights[minCol]+'px';
    if(isHome){
      c.classList.remove('corner-tl-12','corner-tr-12');
      if(firstInCol[minCol]){
        if(minCol===0)c.classList.add('corner-tl-12');
        if(minCol===cols-1)c.classList.add('corner-tr-12');
        firstInCol[minCol]=false;
      }
    }
    heights[minCol]+=c.offsetHeight+gap;
  });
  grid.style.height=(heights.some(h=>h>0)?Math.max(...heights):0)+'px';
  grid.classList.add('layouted');
  if(isHome){
    const syncScope=grid.parentElement?.classList?.contains('christmas-gallery-grid-wrap')
      ||grid.parentElement?.classList?.contains('generate-gallery-grid-wrap')
      ?grid.parentElement.parentElement
      :grid.parentElement;
    _syncHomeFilterGrid(syncScope);
  }
}
function _syncHomeAiLayout(){
  const app=document.querySelector('.app');
  if(!app)return;
  const isHome=state.page==='home';
  const isGenerate=state.page==='generate'||state.page==='solution';
  const hidePanel=state.page==='project'||state.page==='collection';
  app.classList.toggle('home-ai-float',isHome);
  app.classList.toggle('generate-mode',isGenerate||state.mainTab==='generate');
  app.classList.toggle('ai-has-chat',(isGenerate||state.mainTab==='generate')&&aiMsgs.length>0);
  app.classList.toggle('no-ai-panel',hidePanel);
}
function initMasonry(grid){
  const layout=()=>_layoutMasonryGrid(grid);
  layout();
  grid.querySelectorAll('img').forEach(img=>{
    if(img.complete)return;
    img.addEventListener('load',layout,{once:true});
    img.addEventListener('error',layout,{once:true});
  });
  if(!window._masonryResize){
    window._masonryResize=true;
    window.addEventListener('resize',()=>{
      document.querySelectorAll('.img-grid').forEach(g=>_layoutMasonryGrid(g));
      _syncHomeFilterGrid();
    });
  }
}
function _homeHoverHtml(idx,id){
  const tagPool=['品牌营销','极简风格','视觉风格','插画手绘','3D立体','扁平矢量','节日营销','电商功能','动效场景','创意排版','酸性风格','潮流文化'];
  const t1=tagPool[idx%tagPool.length];
  const t2=tagPool[(idx*3+5)%tagPool.length];
  const fav=2400+((idx*317)%5800);
  const starSvg=`<svg width="14" height="14" viewBox="0 0 13.866 13.866" fill="none"><path d="M5.1715,1.2802C5.6516,0.2972,6.8295,-0.1064,7.8024,0.3787C8.1898,0.5719,8.5034,0.8887,8.6946,1.2802L9.5779,3.0887C9.7,3.3386,9.9359,3.5118,10.2088,3.5518L12.1841,3.8419C13.2578,3.9995,14.0016,5.0067,13.8456,6.0915C13.7835,6.5234,13.5822,6.9227,13.2728,7.2273L11.8435,8.6351C11.646,8.8296,11.5559,9.1098,11.6025,9.3844L11.9399,11.3722C12.1233,12.4526,11.4052,13.4787,10.3359,13.664C9.9101,13.7378,9.4721,13.6677,9.0897,13.4646L7.3229,12.5261C7.0788,12.3964,6.7872,12.3964,6.5431,12.5261L4.7764,13.4646C3.8161,13.9747,2.6283,13.6016,2.1235,12.6314C1.9225,12.245,1.8531,11.8024,1.9261,11.3722L2.2635,9.3844C2.3102,9.1098,2.22,8.8296,2.0226,8.6351L0.5932,7.2273C-0.1837,6.4622,-0.1996,5.2056,0.5577,4.4206C0.8593,4.108,1.2544,3.9046,1.6819,3.8419L3.6572,3.5518C3.9301,3.5118,4.166,3.3386,4.2881,3.0887L5.1715,1.2802ZM7.267,1.4749C6.8933,1.2886,6.4408,1.4436,6.2564,1.8212L5.373,3.6297C5.0747,4.2404,4.4982,4.6636,3.8312,4.7616L1.8559,5.0516C1.6917,5.0757,1.5399,5.1538,1.4241,5.2739C1.1332,5.5754,1.1393,6.0581,1.4377,6.352L2.8671,7.7597C3.3497,8.2351,3.5699,8.9199,3.456,9.5911L3.1186,11.5789C3.0905,11.7441,3.1172,11.9141,3.1944,12.0625C3.3883,12.4352,3.8445,12.5785,4.2134,12.3826L5.9801,11.4441C6.5767,11.1272,7.2894,11.1272,7.8859,11.4441L9.6527,12.3826C9.7996,12.4606,9.9678,12.4875,10.1314,12.4592C10.5421,12.388,10.8179,11.9939,10.7475,11.5789L10.4101,9.5911C10.2961,8.9199,10.5164,8.2351,10.999,7.7597L12.4283,6.352C12.5472,6.2349,12.6245,6.0816,12.6483,5.9157C12.7083,5.499,12.4225,5.1121,12.0102,5.0516L10.0348,4.7616C9.3679,4.6636,8.7913,4.2404,8.493,3.6297L7.6096,1.8212C7.5362,1.6708,7.4158,1.5491,7.267,1.4749Z" fill="#FFFFFF"/></svg>`;
  return `<div class="hover-mask hover-mask--dir"><div class="hover-dir-body"><div class="hover-meta"><div class="hover-tags"><span class="hover-tag">${t1}</span><span class="hover-tag">${t2}</span></div><div class="hover-fav">${starSvg}${fav}</div></div><button type="button" class="hover-reuse-btn" onclick="event.stopPropagation();goReuseFromHome(${id})">复用灵感 生成方案</button></div></div>`;
}
function _dirHoverHtml(idx,id,reuseFn='goReuseFromHome'){
  const tagPool=['盲盒抽奖','极简风格','视觉风格','插画手绘','3D立体','扁平矢量','节日营销','电商功能','动效场景','创意排版','酸性风格','潮流文化'];
  const t1=tagPool[idx%tagPool.length];
  const t2=tagPool[(idx*3+5)%tagPool.length];
  const fav=2400+((idx*317)%5800);
  const starSvg=`<svg width="14" height="14" viewBox="0 0 13.866 13.866" fill="none"><path d="M5.1715,1.2802C5.6516,0.2972,6.8295,-0.1064,7.8024,0.3787C8.1898,0.5719,8.5034,0.8887,8.6946,1.2802L9.5779,3.0887C9.7,3.3386,9.9359,3.5118,10.2088,3.5518L12.1841,3.8419C13.2578,3.9995,14.0016,5.0067,13.8456,6.0915C13.7835,6.5234,13.5822,6.9227,13.2728,7.2273L11.8435,8.6351C11.646,8.8296,11.5559,9.1098,11.6025,9.3844L11.9399,11.3722C12.1233,12.4526,11.4052,13.4787,10.3359,13.664C9.9101,13.7378,9.4721,13.6677,9.0897,13.4646L7.3229,12.5261C7.0788,12.3964,6.7872,12.3964,6.5431,12.5261L4.7764,13.4646C3.8161,13.9747,2.6283,13.6016,2.1235,12.6314C1.9225,12.245,1.8531,11.8024,1.9261,11.3722L2.2635,9.3844C2.3102,9.1098,2.22,8.8296,2.0226,8.6351L0.5932,7.2273C-0.1837,6.4622,-0.1996,5.2056,0.5577,4.4206C0.8593,4.108,1.2544,3.9046,1.6819,3.8419L3.6572,3.5518C3.9301,3.5118,4.166,3.3386,4.2881,3.0887L5.1715,1.2802ZM7.267,1.4749C6.8933,1.2886,6.4408,1.4436,6.2564,1.8212L5.373,3.6297C5.0747,4.2404,4.4982,4.6636,3.8312,4.7616L1.8559,5.0516C1.6917,5.0757,1.5399,5.1538,1.4241,5.2739C1.1332,5.5754,1.1393,6.0581,1.4377,6.352L2.8671,7.7597C3.3497,8.2351,3.5699,8.9199,3.456,9.5911L3.1186,11.5789C3.0905,11.7441,3.1172,11.9141,3.1944,12.0625C3.3883,12.4352,3.8445,12.5785,4.2134,12.3826L5.9801,11.4441C6.5767,11.1272,7.2894,11.1272,7.8859,11.4441L9.6527,12.3826C9.7996,12.4606,9.9678,12.4875,10.1314,12.4592C10.5421,12.388,10.8179,11.9939,10.7475,11.5789L10.4101,9.5911C10.2961,8.9199,10.5164,8.2351,10.999,7.7597L12.4283,6.352C12.5472,6.2349,12.6245,6.0816,12.6483,5.9157C12.7083,5.499,12.4225,5.1121,12.0102,5.0516L10.0348,4.7616C9.3679,4.6636,8.7913,4.2404,8.493,3.6297L7.6096,1.8212C7.5362,1.6708,7.4158,1.5491,7.267,1.4749Z" fill="#FFFFFF"/></svg>`;
  return `<div class="hover-mask hover-mask--dir"><div class="hover-dir-body"><div class="hover-meta"><div class="hover-tags"><span class="hover-tag">${t1}</span><span class="hover-tag">${t2}</span></div><div class="hover-fav">${starSvg}${fav}</div></div><button type="button" class="hover-reuse-btn" onclick="event.stopPropagation();${reuseFn}(${id})">复用灵感 生成方案</button></div></div>`;
}
function _isGenerateContext(){
  return state.page==='generate'||state.mainTab==='generate';
}
function _highlightGenerateAiSec(){
  if(!_isGenerateContext())return;
  const chat=document.getElementById('aiChat');
  if(!chat)return;
  chat.querySelectorAll('.ai-sec[data-left-view]').forEach(sec=>{
    const view=sec.dataset.leftView;
    const tab=sec.dataset.dirTab;
    const active=view===state.generateLeftView&&(view!=='dir'||String(state.dirTab)===tab);
    sec.classList.toggle('is-active',active);
  });
}
function _syncGenerateLeftContentClasses(el){
  if(!el||state.page!=='generate')return;
  const view=state.generateLeftView||'hero';
  const genLeft=view!=='hero';
  el.classList.toggle('content--dir-results',view==='dir'||view==='christmas');
  el.classList.toggle('content--generate-panel',genLeft&&view!=='dir'&&view!=='reuse-canvas'&&view!=='christmas');
  el.classList.toggle('content--reuse-canvas',view==='reuse-canvas');
}
async function setGenerateLeftPanel(view,tab=0,opts={}){
  const pushStack=opts.pushStack!==false;
  if(!_isGenerateContext()){
    await goDirResults(tab);
    return;
  }
  const prevView=state.generateLeftView||'hero';
  const prevTab=state.dirTab||0;
  if(pushStack&&view!=='hero'&&prevView!=='hero'&&prevView!==view){
    _pushGenerateLeftView(prevView,prevTab);
  }
  if(view==='hero')state.leftViewStack=[];
  state.generateLeftView=view;
  state.dirTab=tab;
  state.dirResultsMode=view==='dir';
  state.homeGridRepo=view==='dir'?(DIR_TABS[tab]?.repo??null):(view==='christmas'?CHRISTMAS_REPO:null);
  saveDirViewState();
  if(view==='dir'||view==='christmas')await reloadManifest();
  const el=document.getElementById('contentArea');
  if(!el)return;
  _syncGenerateLeftContentClasses(el);
  if(view==='hero')renderGenerateHero(el);
  else _renderGenerateLeft(el);
  el.scrollTop=0;
  if(view==='dir'||view==='christmas'){
    _initImgGrids(el);
    bindStickyFilter(el);
  }
  _highlightGenerateAiSec();
  if(view==='dir'){
    const sec=document.getElementById('dirSec'+tab);
    if(sec)sec.scrollIntoView({behavior:'smooth',block:'nearest'});
  }
  saveCurrentProject();
}
function _fitReuseOutputDimensions(nw,nh){
  if(!nw||!nh)return {width:REUSE_OUTPUT_MAX_W,height:REUSE_OUTPUT_MAX_H};
  const scale=Math.min(REUSE_OUTPUT_MAX_W/nw,REUSE_OUTPUT_MAX_H/nh,1);
  return {
    width:Math.max(1,Math.round(nw*scale)),
    height:Math.max(1,Math.round(nh*scale))
  };
}
function _probeImageNaturalSize(url,cb,domImg){
  if(domImg?.complete&&domImg.naturalWidth){cb(domImg.naturalWidth,domImg.naturalHeight);return;}
  if(!url){cb(0,0);return;}
  const img=new Image();
  img.onload=()=>cb(img.naturalWidth,img.naturalHeight);
  img.onerror=()=>cb(0,0);
  img.src=url;
}
function _reuseCanvasRefDisplaySize(nw,nh){
  const refW=REUSE_CANVAS_REF_DISPLAY_W;
  const refH=Math.max(1,Math.round(refW*(nh/nw)));
  return {refW,refH};
}
function _reuseCanvasEffectDisplaySize(nw,nh,refH){
  let effectW=REUSE_CANVAS_REF_DISPLAY_W;
  let effectH=Math.max(1,Math.round(effectW*(nh/nw)));
  if(refH&&effectH>refH){
    effectH=refH;
    effectW=Math.max(1,Math.round(effectH*(nw/nh)));
  }
  return {effectW,effectH};
}
function _reuseCanvasPosterEffectDisplaySize(nw,nh){
  const effectW=REUSE_CANVAS_REF_DISPLAY_W;
  const effectH=Math.max(1,Math.round(effectW*(nh/nw)));
  return {effectW,effectH};
}
function _getReuseCanvasDisplayDims(){
  const refNw=_reuseReqCtx?.refNaturalWidth;
  const refNh=_reuseReqCtx?.refNaturalHeight;
  const upNw=_reuseReqCtx?.uploadNaturalWidth;
  const upNh=_reuseReqCtx?.uploadNaturalHeight;
  const effectNw=_reuseReqCtx?.effectNaturalWidth;
  const effectNh=_reuseReqCtx?.effectNaturalHeight;
  const ref=refNw&&refNh?_reuseCanvasRefDisplaySize(refNw,refNh):{refW:300,refH:450};
  const fx=_hasChristmasReuseContext()&&effectNw&&effectNh
    ?_reuseCanvasPosterEffectDisplaySize(effectNw,effectNh)
    :upNw&&upNh
    ?_reuseCanvasEffectDisplaySize(upNw,upNh,ref.refH)
    :_isReuseCanvasDirectGenerate()&&refNw&&refNh
    ?_reuseCanvasEffectDisplaySize(refNw,refNh,ref.refH)
    :{effectW:300,effectH:450};
  return {...ref,...fx};
}
function _applyReuseCanvasLayout(){
  const disp=_getReuseCanvasDisplayDims();
  const refEl=document.querySelector('.reuse-canvas-ref');
  const effectPhone=document.querySelector('.reuse-canvas-effect-phone')
    ||document.querySelector('.reuse-canvas-effect-col--direct .solution-effect-load');
  const spacer=document.querySelector('.reuse-canvas-connector-spacer:not(.reuse-canvas-connector-spacer--flat)');
  const poster=_hasChristmasReuseContext();
  if(refEl){
    refEl.style.width=`${disp.refW}px`;
    refEl.style.height=`${disp.refH}px`;
  }
  if(effectPhone){
    effectPhone.style.width=`${disp.effectW}px`;
    if(poster&&effectPhone.classList.contains('is-loaded')){
      effectPhone.style.height='auto';
    }else{
      effectPhone.style.height=`${disp.effectH}px`;
    }
  }
  if(spacer){
    const crossSize=Math.max(disp.refH,240,disp.effectH);
    spacer.style.height=`${crossSize}px`;
    spacer.style.marginTop='0';
  }
  _updateReuseCanvasBoardConnector(disp);
  const effectLoad=document.getElementById('reuseCanvasEffectLoad');
  if(effectLoad&&_reuseReqCtx?.outputWidth&&_reuseReqCtx?.outputHeight){
    effectLoad.dataset.outputWidth=String(_reuseReqCtx.outputWidth);
    effectLoad.dataset.outputHeight=String(_reuseReqCtx.outputHeight);
  }
}
function _updateReuseCanvasBoardConnector(disp){
  const board=document.querySelector('.reuse-canvas-board');
  const svg=board?.querySelector('.reuse-canvas-board-connector');
  if(!board||!svg)return;
  const confirmed=board.classList.contains('is-confirmed');
  const direct=board.classList.contains('is-direct');
  const tmp=document.createElement('div');
  tmp.innerHTML=_reuseCanvasBoardConnectorSvg(confirmed,disp,{direct});
  const next=tmp.firstElementChild;
  if(next)svg.replaceWith(next);
}
function _syncReuseCanvasRefDimensions(refSrc){
  const url=refSrc||state.selectedImgSrc||_reuseReqCtx?.imgSrc||'';
  if(!url)return;
  _probeImageNaturalSize(url,(nw,nh)=>{
    if(!nw||!nh)nw=2,nh=3;
    if(_reuseReqCtx){
      _reuseReqCtx.refNaturalWidth=nw;
      _reuseReqCtx.refNaturalHeight=nh;
    }
    _applyReuseCanvasLayout();
  },document.querySelector('.reuse-canvas-ref img'));
}
function _getReuseUploadProbeImg(){
  return document.querySelector('#aiReuseReqPreviewImg, #reuseCanvasUploadPreview .reuse-canvas-pending-upload-img, #reuseCanvasUploadPreview .reuse-canvas-req-upload-img');
}
function _syncReuseCanvasEffectDimensions(){
  if(_hasChristmasReuseContext()){
    const effectUrl=_reuseEffectImageSrc().split('?')[0];
    const upUrl=_getReuseReqUploadSrc();
    const finish=()=>_applyReuseCanvasLayout();
    _probeImageNaturalSize(effectUrl,(nw,nh)=>{
      if(_reuseReqCtx&&nw&&nh){
        _reuseReqCtx.effectNaturalWidth=nw;
        _reuseReqCtx.effectNaturalHeight=nh;
        _reuseReqCtx.outputWidth=nw;
        _reuseReqCtx.outputHeight=nh;
      }
      if(upUrl){
        _probeImageNaturalSize(upUrl,(upNw,upNh)=>{
          if(_reuseReqCtx&&upNw&&upNh){
            _reuseReqCtx.uploadNaturalWidth=upNw;
            _reuseReqCtx.uploadNaturalHeight=upNh;
          }
          finish();
        },_getReuseUploadProbeImg());
      }else finish();
    },document.querySelector('#reuseCanvasEffectLoad .solution-effect-final'));
    return;
  }
  let url=_getReuseReqUploadSrc();
  if(!url&&_isReuseCanvasDirectGenerate()){
    url=state.selectedImgSrc||_reuseReqCtx?.imgSrc||'';
  }
  if(!url){
    if(_reuseReqCtx){
      delete _reuseReqCtx.uploadNaturalWidth;
      delete _reuseReqCtx.uploadNaturalHeight;
      delete _reuseReqCtx.effectNaturalWidth;
      delete _reuseReqCtx.effectNaturalHeight;
      delete _reuseReqCtx.outputWidth;
      delete _reuseReqCtx.outputHeight;
    }
    _applyReuseCanvasLayout();
    return;
  }
  const apply=(nw,nh)=>{
    if(!nw||!nh)return;
    const output=_fitReuseOutputDimensions(nw,nh);
    if(_reuseReqCtx){
      _reuseReqCtx.uploadNaturalWidth=nw;
      _reuseReqCtx.uploadNaturalHeight=nh;
      _reuseReqCtx.outputWidth=output.width;
      _reuseReqCtx.outputHeight=output.height;
    }
    _applyReuseCanvasLayout();
  };
  _probeImageNaturalSize(url,apply,_getReuseUploadProbeImg());
}
function _syncReuseCanvasImageDimensions(refSrc){
  _syncReuseCanvasRefDimensions(refSrc);
  _syncReuseCanvasEffectDimensions();
}
function _reuseCanvasPendingUploadPh(){
  return `<span class="reuse-canvas-pending-upload-ph">${_reuseReqUploadIconSvg()}</span><img class="reuse-canvas-pending-upload-img" src="" alt="" loading="lazy">`;
}
function _reuseCanvasHeadTitle(){
  const msgs=(_isGenerateContext()&&generateAiMsgs.length?generateAiMsgs:null)||aiMsgs||[];
  for(let i=msgs.length-1;i>=0;i--){
    const m=msgs[i];
    if(m.role!=='user')continue;
    const t=String(m.text||'').replace(/<[^>]+>/g,'').trim();
    if(!t)continue;
    const hit=t.match(/([\u4e00-\u9fa5A-Za-z0-9]{2,12}(?:节)?海报)/);
    if(hit&&hit[1])return `${hit[1]}参考`;
    if(/海报/.test(t)){
      const cleaned=t.replace(/^我要找高质量的?|^我要做一个|^我要/,'').replace(/[。！!…]+$/,'').trim();
      return /参考$/.test(cleaned)?cleaned:`${cleaned}参考`;
    }
  }
  const scene=state.reuseSceneDesc||_reuseReqCtx?.sceneDesc||'';
  if(scene){
    const base=_projectDisplayTitle(scene).replace(/项目$/,'').trim();
    if(base)return /参考$/.test(base)?base:`${base}参考`;
  }
  return '海报参考';
}
function _reuseCanvasArrowHead(tipX,tipY){
  return `<polygon points="${tipX},${tipY} ${tipX-8},${tipY-4} ${tipX-8},${tipY+4}" fill="#FF6200"/>`;
}
function _reuseCanvasElbowPath(x0,y0,bendX,y1,xEnd,r){
  const up=y1<y0;
  let d=`M ${x0} ${y0} H ${bendX-r}`;
  if(up){
    d+=` A ${r} ${r} 0 0 0 ${bendX} ${y0-r}`;
    d+=` V ${y1+r}`;
    d+=` A ${r} ${r} 0 0 1 ${bendX+r} ${y1}`;
  }else{
    d+=` A ${r} ${r} 0 0 1 ${bendX} ${y0+r}`;
    d+=` V ${y1-r}`;
    d+=` A ${r} ${r} 0 0 0 ${bendX+r} ${y1}`;
  }
  d+=` H ${xEnd}`;
  return d;
}
function _reuseCanvasBoardConnectorSvg(confirmed,dims,opts={}){
  const direct=!!opts.direct;
  const d=dims||_getReuseCanvasDisplayDims();
  const refW=d.refW,refH=d.refH,gap1=60,cardW=360,cardH=240,headH=48,gap2=66,fxH=d.effectH,fxW=d.effectW;
  const r=16;
  const crossSize=Math.max(refH,cardH,fxH);
  const refMidY=crossSize/2;
  const cardTopY=(crossSize-cardH)/2;
  const headMidY=cardTopY+headH/2;
  const fxMidY=crossSize/2;
  const cardLeftX=refW+gap1;
  const bendX=refW+gap1/2;
  let boardH=crossSize;
  let boardW=cardLeftX+cardW;
  let path='';
  let arrows='';
  if(direct&&confirmed){
    boardW=refW+gap1+fxW;
    path=`M ${refW} ${refMidY} L ${refW+gap1-8} ${refMidY}`;
    arrows=_reuseCanvasArrowHead(refW+gap1,refMidY);
    return `<svg class="reuse-canvas-board-connector" viewBox="0 0 ${boardW} ${boardH}" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="${path}" stroke="#FF6200" stroke-width="2" stroke-linecap="round"/>
    ${arrows}
  </svg>`;
  }else{
    path=_reuseCanvasElbowPath(refW,refMidY,bendX,headMidY,cardLeftX-8,r);
    arrows=_reuseCanvasArrowHead(cardLeftX,headMidY);
    if(confirmed){
      const cardRightX=cardLeftX+cardW;
      const fxLeftX=cardRightX+gap2;
      const bend2X=cardRightX+gap2/2;
      boardW=fxLeftX+fxW;
      path+=` ${_reuseCanvasElbowPath(cardRightX,headMidY,bend2X,fxMidY,fxLeftX-8,r)}`;
      arrows+=_reuseCanvasArrowHead(fxLeftX,fxMidY);
    }
  }
  return `<svg class="reuse-canvas-board-connector" viewBox="0 0 ${boardW} ${boardH}" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="${path}" stroke="#FF6200" stroke-width="2" stroke-linecap="round"/>
    ${arrows}
  </svg>`;
}
function _reuseCanvasConnectorSpacer(flat){
  return `<div class="reuse-canvas-connector-spacer${flat?' reuse-canvas-connector-spacer--flat':''}" aria-hidden="true"></div>`;
}
function _escHtml(s){
  return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function _reuseCanvasCheckIconSvg(){
  return `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="8" fill="#FF6200"/><path d="M4.5 8.2 6.6 10.3 11.5 5.4" stroke="#FFFFFF" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function _renderReuseCanvasPendingCard(){
  const uploadSrc=_getReuseReqUploadSrc();
  const draftText=(_reuseReqCtx?.draftText||'').trim();
  const ready=!!(uploadSrc||draftText);
  const uploadInner=uploadSrc
    ?`<span class="reuse-canvas-pending-upload-ph" style="display:none">${_reuseReqUploadIconSvg()}</span><img class="reuse-canvas-pending-upload-img" src="${uploadSrc}" alt="" loading="lazy">`
    :_reuseCanvasPendingUploadPh();
  const uploadCls=`reuse-canvas-pending-upload${uploadSrc?' has-image':''}`;
  return `<div class="reuse-canvas-pending-card" aria-hidden="false">
    <div class="reuse-canvas-pending-head">
      <span class="reuse-canvas-pending-head-text">等待需求输入中</span>
    </div>
    <div class="reuse-canvas-pending-body">
      <input type="file" id="reuseCanvasFileInput" class="reuse-canvas-file-input" accept="image/png,image/jpeg,image/jpg,image/webp,image/gif" onchange="onReuseReqFileSelect(event)">
      <label class="${uploadCls}" id="reuseCanvasUploadPreview" for="reuseCanvasFileInput">${uploadInner}</label>
      <div class="reuse-canvas-pending-copy">
        <textarea class="reuse-canvas-pending-desc" id="reuseCanvasReqDesc" placeholder="上传底图或简单描述需求...">${_escHtml(draftText)}</textarea>
        <button type="button" class="reuse-canvas-pending-btn${ready?' is-ready':''}" id="reuseCanvasConfirmBtn"${ready?'':' disabled'} onclick="confirmReuseRequirement()">确定</button>
      </div>
    </div>
  </div>`;
}
function _renderReuseCanvasConfirmedCard(){
  const text=_escHtml((_reuseReqCtx?.reqText||_reuseReqCtx?.sceneDesc||'').trim()||'已提交需求描述');
  const uploadSrc=_reuseReqCtx?.uploadSrc||'';
  const uploadPh=uploadSrc
    ?`<img class="reuse-canvas-req-upload-img" src="${uploadSrc}" alt="需求底图" loading="lazy">`
    :`<span class="reuse-canvas-req-upload-ph">${_reuseReqUploadIconSvg()}</span>`;
  const uploadCls=`reuse-canvas-req-upload${uploadSrc?' has-image':''}`;
  return `<div class="reuse-canvas-req-card is-confirmed" id="reuseCanvasReqCard">
    <div class="reuse-canvas-req-head">
      <span class="reuse-canvas-req-head-check">${_reuseCanvasCheckIconSvg()}</span>
      <span class="reuse-canvas-req-head-text">需求输入完成</span>
    </div>
    <div class="reuse-canvas-req-body">
      <div class="${uploadCls}" id="reuseCanvasUploadPreview">${uploadPh}</div>
      <p class="reuse-canvas-req-desc">${text}</p>
    </div>
  </div>`;
}
function _renderReuseCanvasEffectCol(refSrc){
  const blurSrc=_reuseReqCtx?.uploadSrc||refSrc||'';
  const outW=_reuseReqCtx?.outputWidth||'';
  const outH=_reuseReqCtx?.outputHeight||'';
  const dimAttr=outW&&outH?` data-output-width="${outW}" data-output-height="${outH}"`:'';
  const direct=_isReuseCanvasDirectGenerate();
  const poster=_hasChristmasReuseContext();
  const actions=_solutionActionsHtml(refSrc);
  const loadHtml=`<div class="solution-effect-load is-loading" id="reuseCanvasEffectLoad"${dimAttr}>
        <img class="solution-effect-blur" src="${blurSrc}" alt="">
        <img class="solution-effect-final" src="${_reuseEffectImageSrc()}" alt="生成效果">
        <div class="solution-effect-shimmer" aria-hidden="true"></div>
      </div>`;
  if(direct||poster){
    return `<div class="reuse-canvas-effect-col reuse-canvas-effect-col--direct${poster?' reuse-canvas-effect-col--poster':''}">${loadHtml}${actions}</div>`;
  }
  return `<div class="reuse-canvas-effect-col">
    <div class="reuse-canvas-effect-phone">${loadHtml}</div>
    ${actions}
  </div>`;
}
function renderGenerateReuseCanvas(el){
  const refSrc=state.selectedImgSrc||_reuseReqCtx?.imgSrc||(homeImages[0]&&homeImages[0].src)||'';
  const title=_reuseCanvasHeadTitle();
  const confirmed=!!_reuseReqCtx?.confirmed;
  const direct=_isReuseCanvasDirectGenerate();
  const menuIcon=`<svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 6.5h16M4 12h16M4 17.5h16" stroke="#11192D" stroke-width="1.8" stroke-linecap="round"/></svg>`;
  const closeBtn=_shouldShowGenerateLeftClose()
    ?`<button type="button" class="reuse-canvas-close" onclick="closeGenerateLeftPanel()" aria-label="关闭"><svg width="20" height="20" viewBox="0 0 16 16" fill="none"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>`
    :'';
  const boardMid=confirmed
    ?direct
      ?_renderReuseCanvasEffectCol(refSrc)
      :`${_renderReuseCanvasConfirmedCard()}${_reuseCanvasConnectorSpacer(true)}${_renderReuseCanvasEffectCol(refSrc)}`
    :`${_renderReuseCanvasPendingCard()}`;
  el.innerHTML=`
    <div class="reuse-canvas-page">
      <div class="reuse-canvas-head">
        <div class="reuse-canvas-head-l">
          <button type="button" class="reuse-canvas-menu" aria-label="菜单">${menuIcon}</button>
          <span class="reuse-canvas-title">${title}</span>
        </div>
        ${closeBtn}
      </div>
      <div class="reuse-canvas-stage" id="reuseCanvasViewport">
        <div class="reuse-canvas-board-pan" id="reuseCanvasBoard">
          <div class="reuse-canvas-board${confirmed?' is-confirmed':''}${direct?' is-direct':''}">
            ${_reuseCanvasBoardConnectorSvg(confirmed,_getReuseCanvasDisplayDims(),{direct})}
            <div class="reuse-canvas-ref"><img src="${refSrc}" alt="${title}"></div>
            ${_reuseCanvasConnectorSpacer(false)}
            ${boardMid}
          </div>
        </div>
      </div>
      <div class="reuse-canvas-foot">${_solutionToolbarHtml()}</div>
    </div>`;
  initReuseCanvas();
  initSolutionToolbar();
  if(!confirmed){
    bindReuseCanvasUpload();
    bindReuseCanvasDesc();
  }
  requestAnimationFrame(()=>{
    _syncReuseReqPanels();
    _syncReuseCanvasImageDimensions(refSrc);
    if(confirmed){
      const box=document.getElementById('reuseCanvasEffectLoad');
      if(box&&_reuseReqCtx?.effectLoaded){
        box.classList.add('is-loaded');
        box.classList.remove('is-loading');
        _flushSolutionGenComplete();
      }else if(!solutionEffectTimer&&!solutionGenCompleteStep){
        initSolutionEffectLoad('reuseCanvasEffectLoad');
      }
    }
  });
}
function _renderGenerateLeft(el){
  switch(state.generateLeftView){
    case 'dir':renderDirResults(el);break;
    case 'christmas':renderChristmasGallery(el);break;
    case 'reuse-canvas':renderGenerateReuseCanvas(el);break;
    case 'analysis':renderGenerateAnalysis(el);break;
    case 'strategy':renderGenerateStrategy(el);break;
    default:renderGenerateHero(el);break;
  }
}
function renderGenerateHero(el){
  const g=INSPIRE_V3.generate;
  el.innerHTML=`<div class="generate-hero"><h1 class="generate-hero-title">${g.heroTitle}</h1><p class="generate-hero-subtitle">${g.heroSubtitle}</p></div>`;
}
function renderGenerateAnalysis(el){
  el.innerHTML=`${_generateLeftHeadHtml('淘宝金币需求分析')}<div class="generate-left-panel fade-in">
    <h2 class="generate-left-title">淘宝金币需求分析</h2>
    <p class="generate-left-desc">基于「提升签到率」的核心目标，需要在视觉吸引力与玩法新鲜感之间找到平衡。建议以盲盒等不确定性玩法为切入点，强化每日签到的期待感与游戏化体验。</p>
  </div>`;
}
function renderGenerateStrategy(el){
  el.innerHTML=`${_generateLeftHeadHtml('核心设计策略')}<div class="generate-left-panel fade-in">
    <h2 class="generate-left-title">核心设计策略</h2>
    <ul class="generate-left-list">
      <li>利用盲盒不确定性激发用户参与感</li>
      <li>结合签到行为养成每日访问习惯</li>
      <li>视觉强反馈强化「开盒」惊喜瞬间</li>
      <li>叠加连续签到奖励机制提升留存</li>
    </ul>
  </div>`;
}
function _initGenerateAiLink(){
  const chat=document.getElementById('aiChat');
  if(!chat||chat.dataset.generateLinkBound)return;
  chat.dataset.generateLinkBound='1';
  chat.addEventListener('click',e=>{
    if(!_isGenerateContext())return;
    if(e.target.closest('.ai-btn-full'))return;
    const sec=e.target.closest('.ai-sec[data-left-view]');
    if(!sec)return;
    setGenerateLeftPanel(sec.dataset.leftView,parseInt(sec.dataset.dirTab||'0',10));
  });
}
function renderChristmasGallery(el){
  homeImages=_buildSortedRepo(CHRISTMAS_REPO,'圣诞');
  const menuIcon=`<svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 6.5h16M4 12h16M4 17.5h16" stroke="#11192D" stroke-width="1.8" stroke-linecap="round"/></svg>`;
  const closeBtn=_shouldShowGenerateLeftClose()
    ?`<button type="button" class="christmas-gallery-close" onclick="closeGenerateLeftPanel()" aria-label="关闭"><svg width="20" height="20" viewBox="0 0 16 16" fill="none"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>`
    :'';
  el.innerHTML=`
    <div class="christmas-gallery-page">
      <div class="christmas-gallery-head">
        <div class="christmas-gallery-head-l">
          <button type="button" class="christmas-gallery-menu" aria-label="菜单">${menuIcon}</button>
          <span class="christmas-gallery-title">${CHRISTMAS_GALLERY_TITLE}</span>
        </div>
        ${closeBtn}
      </div>
      <div class="christmas-gallery-body">
        <div class="dir-results-sticky christmas-gallery-sticky">
          ${_homeFilterRowHtml(`
              <span class="cat-pill active" onclick="setCat(this)">最新</span>
              <span class="cat-pill" onclick="setCat(this)">传播海报</span>
              <span class="cat-pill" onclick="setCat(this)">业务功能</span>
              <span class="cat-pill" onclick="setCat(this)">外宣传播</span>
              <span class="cat-pill" onclick="setCat(this)">类型构成</span>
              <span class="cat-pill" onclick="setCat(this)">格式类型</span>
              <span class="cat-pill" onclick="setCat(this)">视觉构成</span>
              <span class="cat-pill" onclick="setCat(this)">案例来源</span>
            `)}
        </div>
        <div class="christmas-gallery-grid-wrap">
          <div class="img-grid img-grid--home">
            ${homeImages.map((img,idx)=>`
              <div class="img-card" onclick="openDetailOverlay(${img.id})">
                <div class="pic"><img src="${img.src}" alt="" loading="lazy">${_dirHoverHtml(idx,img.id,'goReuseFromStream')}${idx===0?'<div class="expert-badge"><img class="avatar" src="images-v3/expert-avatar.png" alt=""><span class="label">专家精选</span></div>':''}${idx===4?'<div class="christmas-slide-badge">1/6</div>':''}</div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    </div>`;
  _initImgGrids(el);
  bindStickyFilter(el);
}
function renderDirResults(el){
  const tab=state.dirTab||0;
  const repo=DIR_TABS[tab].repo;
  homeImages=repo?_buildSortedRepo(repo,'推荐'):[];
  const tabsHtml=DIR_TABS.map((t,i)=>`<button type="button" class="dir-tab${i===tab?' active':''}" onclick="switchDirTab(${i})">${t.label}</button>`).join('');
  const inGen=_isGenerateContext();
  const backFn=inGen?'closeGenerateLeftPanel()':(_isGenerateContext()?'exitDirResults()':'goHome()');
  const headBlock=inGen
    ?`${_generateLeftHeadHtml(DIR_TABS[tab].label)}`
    :`<div class="dir-results-head"><button type="button" class="solution-back" onclick="${backFn}" aria-label="返回"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg></button><div class="dir-tabs">${tabsHtml}</div></div>`;
  const tabsRow=inGen?`<div class="dir-results-sticky dir-gallery-sticky"><div class="dir-results-head dir-results-head--generate"><div class="dir-tabs">${tabsHtml}</div></div>`:`<div class="dir-results-sticky">${headBlock}`;
  const gridWrapOpen=inGen?`<div class="generate-gallery-grid-wrap">`:'';
  const gridWrapClose=inGen?`</div>`:'';
  el.innerHTML=`
    ${tabsRow}
      ${_homeFilterRowHtml(`
          <span class="cat-pill active" onclick="setCat(this)">最新</span>
          <span class="cat-pill" onclick="setCat(this)">抽奖互动</span>
          <span class="cat-pill" onclick="setCat(this)">案例来源</span>
          <span class="cat-pill" onclick="setCat(this)">设计类型</span>
          <span class="cat-pill" onclick="setCat(this)">页面节点</span>
          <span class="cat-pill" onclick="setCat(this)">组件功能</span>
          <span class="cat-pill" onclick="setCat(this)">动效场景</span>
          <span class="cat-pill" onclick="setCat(this)">视觉风格</span>
        `)}
    </div>
    ${gridWrapOpen}<div class="img-grid img-grid--home">
      ${homeImages.map((img,idx)=>`
        <div class="img-card" onclick="${inGen?`openDetailOverlay(${img.id})`:`goReuseFromHome(${img.id})`}">
          <div class="pic"><img src="${img.src}" alt="" loading="lazy">${_dirHoverHtml(idx,img.id,inGen?'goReuseFromStream':'goReuseFromHome')}${idx===0?'<div class="expert-badge"><img class="avatar" src="images-v3/expert-avatar.png" alt=""><span class="label">专家精选</span></div>':''}</div>
        </div>
      `).join('')}
    </div>${gridWrapClose}`;
  _initImgGrids(el);
  bindStickyFilter(el);
}
function renderHome(el){
  if(!aiMsgs.length)state.aiCtx='home';
  _syncAiHints();
  if(state.dirResultsMode){renderDirResults(el);return;}
  homeImages = _buildHomeImages();
  const hoverHtml=(idx,id)=>_homeHoverHtml(idx,id);
  const showCount=!_isGenerateContext();
  el.innerHTML=`
    ${showCount?_homeInspirationCountHtml():''}
    <div class="home-head fade-in">
      <div class="home-title">${INSPIRE_V3.copy.homeTitle}</div>
      <button type="button" class="home-ai-clear-hit" onclick="clearAllAiChat()" aria-label="清空全部对话"></button>
    </div>
    ${_homeFilterRowHtml(`
        <span class="cat-pill active" onclick="setCat(this)">最新</span>
        <span class="cat-pill" onclick="setCat(this)">业务类</span>
        <span class="cat-pill" onclick="setCat(this)">营销传播</span>
        <span class="cat-pill" onclick="setCat(this)">设计类型</span>
        <span class="cat-pill" onclick="setCat(this)">页面节点</span>
        <span class="cat-pill" onclick="setCat(this)">组件功能</span>
        <span class="cat-pill" onclick="setCat(this)">动效场景</span>
        <span class="cat-pill" onclick="setCat(this)">视觉风格</span>
      `)}
    <div class="img-grid img-grid--home">
      ${homeImages.map((img,idx)=>`
        <div class="img-card" onclick="openDetailOverlay(${img.id})">
          <div class="pic"><img src="${img.src}" alt="" loading="lazy">${hoverHtml(idx,img.id)}${idx===0?'<div class="expert-badge"><img class="avatar" src="images-v3/expert-avatar.png" alt=""><span class="label">专家精选</span></div>':''}</div>
        </div>
      `).join('')}
    </div>`;
  _initImgGrids(el);
  bindStickyFilter(el);
}
function renderResults(el){
  state.aiCtx='results';
  resultImages = _buildSortedRepo('home-results-1', '推荐');
  el.innerHTML=`
    <button class="back-btn" onclick="goHome()"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>返回</button>
    <div class="breadcrumb">
      <a onclick="goHome()">首页</a><span class="sep">/</span><a>设计方向1: 盲盒签到</a><span class="sep">/</span><a>设计方向2: 连签打卡挑战</a><span class="sep">/</span><span class="cur">设计方向3: 签到集徽章成就</span>
    </div>
    <div class="filter-row">
      <div class="cat-bar">
        <span class="cat-pill active">最新</span><span class="cat-pill">抽奖互动</span><span class="cat-pill">营销传播</span><span class="cat-pill">设计类型</span><span class="cat-pill">页面节点</span><span class="cat-pill">组件功能</span><span class="cat-pill">动效场景</span><span class="cat-pill">视觉风格</span>
      </div>
      <div class="search-wrap">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
        <input type="text" placeholder="搜索灵感" id="searchInput">
      </div>
    </div>
    <div class="result-head"><h2>设计灵感推荐</h2><span>共 ${resultImages.length} 个结果</span></div>
    <div class="img-grid">
      ${resultImages.map(img=>`
        <div class="img-card" onclick="goReuseFromHome(${img.id})">
          <div class="pic"><img src="${img.src}" alt="" loading="lazy"></div>
        </div>
      `).join('')}
    </div>`;
}
function _solutionToolbarHtml(){
  const icons={
    select:'<svg class="solution-tool-btn-icon-svg solution-tool-btn-icon-svg--17" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4.2 3.8l5.8 11.6 1.8-5.4 5.4-1.8L4.2 3.8z" stroke="#11192D" stroke-width="1.5" stroke-linejoin="round"/></svg>',
    mark:'<img class="solution-tool-btn-icon-img solution-tool-btn-icon-img--20" src="icons-v3/mark.svg" alt="" width="20" height="20" aria-hidden="true">',
    addImage:'<img class="solution-tool-btn-icon-img solution-tool-btn-icon-img--20" src="icons-v3/addimage.svg" alt="" width="20" height="20" aria-hidden="true">',
    genImage:'<img class="solution-tool-btn-icon-img solution-tool-btn-icon-img--20" src="icons-v3/Imagemuse.svg" alt="" width="20" height="20" aria-hidden="true">',
    genDoc:'<img class="solution-tool-btn-icon-img solution-tool-btn-icon-img--20" src="icons-v3/docmuse.svg" alt="" width="20" height="20" aria-hidden="true">'
  };
  const btn=(tip,icon,active)=>`<button type="button" class="solution-tool-btn${active?' active':''}" data-tip="${tip}" aria-label="${tip}">${icons[icon]}</button>`;
  return `<div class="solution-toolbar" id="solutionToolbar">${btn('选择','select',true)}${btn('标记','mark')}${btn('添加图片','addImage')}<span class="solution-toolbar-sep" aria-hidden="true"></span>${btn('生成图片','genImage')}${btn('生成汇报文档','genDoc')}</div>`;
}
function _solutionActionsHtml(sourceSrc){
  const src=sourceSrc||state.selectedImgSrc||'';
  const srcArg=src?JSON.stringify(src):'';
  return `<div class="solution-actions">
    <button type="button" class="solution-action" onclick="event.stopPropagation();onSourceFileClick(${srcArg})">
      <span class="solution-action-icon">D</span>
      源文件
    </button>
    <button type="button" class="solution-action">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/></svg>
      生成设计汇报文档
    </button>
  </div>`;
}
function _isStyleTransferPending(){
  if(state.solutionMode!=='style-transfer')return false;
  if(_styleTransferCtx)return!!_styleTransferCtx.pending;
  const hasGenerating=aiMsgs.some(m=>m.html&&m.html.includes('正在生成效果图'));
  const hasComplete=aiMsgs.some(m=>m.html&&m.html.includes('方案生成完成'));
  return !hasGenerating&&!hasComplete;
}
function _styleTransferReqPlaceholderSvg(){
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`;
}
function _renderStyleTransferStage(styleRefSrc){
  const editIcon=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>`;
  const pending=_isStyleTransferPending();
  const uploadSrc=(_styleTransferCtx?.userUploaded&&_styleTransferCtx?.uploadSrc)||'';
  const reqDesc=(document.getElementById('aiStyleDesc')?.value||'').trim()||STYLE_TRANSFER_DEFAULT_DESC;
  const thumbEmpty=!uploadSrc;
  const reqCardCls=`solution-req-card${pending?' is-pending':' is-visible'}`;
  const pendingCls=pending?' is-pending':'';
  const thumbHtml=`<div class="solution-req-thumb${thumbEmpty?' is-empty':''}" id="solutionReqThumb">
          ${thumbEmpty?`<span class="solution-req-thumb-placeholder">${_styleTransferReqPlaceholderSvg()}</span>`:''}
          <img id="solutionReqThumbImg" src="${uploadSrc}" alt="需求原图">
        </div>`;
  return `<div class="solution-stage solution-stage--style">
    <div class="solution-effect-col">
      <div class="solution-phone solution-phone--source"><img src="${styleRefSrc}" alt="风格参考"></div>
    </div>
    <div class="solution-connector-slot" aria-hidden="true"><div class="solution-connector"></div></div>
    <div class="solution-req-col">
      <div class="${reqCardCls}" id="solutionReqCard">
        <div class="solution-req-head">
          <span class="solution-req-title">需求输入</span>
          <button type="button" class="solution-req-edit" aria-label="编辑">${editIcon}</button>
        </div>
        <div class="solution-req-body">
          ${thumbHtml}
          <p class="solution-req-text" id="solutionReqText">${reqDesc}</p>
        </div>
      </div>
    </div>
    <div class="solution-connector-slot${pendingCls}" id="solutionEffectConnector" aria-hidden="true"><div class="solution-connector"></div></div>
    <div class="solution-effect-col${pendingCls}" id="solutionEffectCol">
      <div class="solution-phone solution-phone--effect">
        <div class="solution-effect-load" id="solutionEffectLoad">
          <img class="solution-effect-blur" src="${uploadSrc||_repoSrc(STYLE_TRANSFER_SOURCE)}" alt="">
          <img class="solution-effect-final" src="${_repoSrc(STYLE_TRANSFER_RESULT)}" alt="生成效果">
          <div class="solution-effect-shimmer" aria-hidden="true"></div>
        </div>
      </div>
      ${_solutionActionsHtml()}
    </div>
  </div>`;
}
function _renderDefaultSolutionStage(leftSrc){
  return `<div class="solution-stage">
    <div class="solution-phone solution-phone--source"><img src="${leftSrc}" alt="灵感原图"></div>
    <div class="solution-connector-slot" aria-hidden="true"><div class="solution-connector"></div></div>
    <div class="solution-effect-col">
      <div class="solution-phone solution-phone--effect">
        <div class="solution-effect-load is-loading" id="solutionEffectLoad">
          <img class="solution-effect-blur" src="${leftSrc}" alt="">
          <img class="solution-effect-final" src="${_reuseEffectImageSrc()}" alt="复用效果">
          <div class="solution-effect-shimmer" aria-hidden="true"></div>
        </div>
      </div>
      ${_solutionActionsHtml()}
    </div>
  </div>`;
}
// ═══════════════════════════════════════
// 4. 方案画布
// ═══════════════════════════════════════
function renderSolution(el){
  state.aiCtx='solution';
  const isStyleTransfer=state.solutionMode==='style-transfer';
  const picked=homeImages.find(i=>i.id===state.selectedImg);
  const leftSrc=state.selectedImgSrc||(picked&&picked.src)||(homeImages[0]&&homeImages[0].src)||'';
  const styleRefSrc=state.selectedImgSrc||leftSrc;
  const backFn=state.solutionReturnPage==='detail-results'
    ?'goDetailResults()'
    :state.solutionReturnPage==='generate'||state.dirResultsMode
    ?'goBackFromSolution()'
    :'goHome()';
  const stageHtml=isStyleTransfer?_renderStyleTransferStage(styleRefSrc):_renderDefaultSolutionStage(leftSrc);
  el.innerHTML=`
    <div class="solution-page">
      <div class="solution-canvas" id="solutionCanvas">
        <div class="solution-head">
          <div class="solution-head-l">
            <button type="button" class="solution-back" onclick="${backFn}" aria-label="返回">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>
            </button>
            <span class="solution-title">${_solutionPageTitle()}</span>
          </div>
        </div>
        <div class="solution-board" id="solutionBoard">
        ${stageHtml}
        </div>
        ${_solutionToolbarHtml()}
      </div>
    </div>`;
  initSolutionCanvas();
  initSolutionToolbar();
  if(isStyleTransfer){
    const pending=_isStyleTransferPending();
    const box=document.getElementById('solutionEffectLoad');
    if(!pending&&box){
      const complete=aiMsgs.some(m=>m.html&&m.html.includes('方案生成完成'));
      const generating=aiMsgs.some(m=>m.html&&m.html.includes('正在生成效果图'));
      if(complete){
        box.classList.add('is-loaded');
        box.classList.remove('is-loading');
      }else if(generating&&!solutionEffectTimer){
        initSolutionEffectLoad(_solutionEffectLoadId());
      }
    }
  }
}
function initSolutionToolbar(){
  const toolbar=document.getElementById('solutionToolbar');
  const head=document.querySelector('.solution-head');
  if(head&&!head.dataset.bound){
    head.dataset.bound='1';
    head.addEventListener('pointerdown',(e)=>e.stopPropagation());
  }
  if(!toolbar||toolbar.dataset.bound)return;
  toolbar.dataset.bound='1';
  toolbar.addEventListener('pointerdown',(e)=>e.stopPropagation());
  toolbar.addEventListener('wheel',(e)=>e.stopPropagation(),{passive:true});
  toolbar.querySelectorAll('.solution-tool-btn').forEach(btn=>{
    btn.addEventListener('click',(e)=>{
      e.stopPropagation();
      toolbar.querySelectorAll('.solution-tool-btn').forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
    });
  });
}
let panZoomCanvasState=null;
let panZoomAnimTimer=null;
function _getPanZoomAnchorOffset(viewport,anchorEl){
  const vRect=viewport.getBoundingClientRect();
  const aRect=anchorEl.getBoundingClientRect();
  return{
    fx:(aRect.left+aRect.right)/2-vRect.left-vRect.width/2,
    fy:(aRect.top+aRect.bottom)/2-vRect.top-vRect.height/2
  };
}
function _computePanZoomForScale(st,targetScale,fx,fy){
  const s0=st.scale;
  const s1=targetScale;
  const ratio=s1/s0;
  return{
    panX:fx*(1-ratio)+st.panX*ratio,
    panY:fy*(1-ratio)+st.panY*ratio
  };
}
function _stopPanZoomAnim(st){
  if(panZoomAnimTimer){clearTimeout(panZoomAnimTimer);panZoomAnimTimer=null;}
  st?.viewport?.classList.remove('is-pan-animating');
}
function _animatePanZoomToScale(st,targetScale,anchorEl){
  if(!st||!anchorEl)return;
  const s1=targetScale;
  if(Math.abs(st.scale-s1)<0.001)return;
  _stopPanZoomAnim(st);
  const {fx,fy}=_getPanZoomAnchorOffset(st.viewport,anchorEl);
  const nextPan=_computePanZoomForScale(st,s1,fx,fy);
  st.viewport.classList.add('is-pan-animating');
  st.scale=s1;
  st.panX=nextPan.panX;
  st.panY=nextPan.panY;
  st.apply?.();
  panZoomAnimTimer=setTimeout(()=>_stopPanZoomAnim(st),360);
}
function onReuseCanvasInputFocus(e){
  const st=panZoomCanvasState;
  if(!st||st.viewport?.id!=='reuseCanvasViewport')return;
  const anchor=e.target?.closest?.('.reuse-canvas-pending-card')||e.target;
  if(!anchor)return;
  _animatePanZoomToScale(st,1,anchor);
}
function resetPanZoomCanvas(){
  const st=panZoomCanvasState;
  if(!st)return;
  _stopPanZoomAnim(st);
  st.scale=1;
  st.panX=0;
  st.panY=0;
  st.apply?.();
}
function initPanZoomCanvas(viewport,board,ignoreSelector){
  if(!viewport||!board)return;
  if(panZoomCanvasState&&panZoomCanvasState.viewport===viewport)return;
  panZoomCanvasState={scale:1,panX:0,panY:0,dragging:false,startX:0,startY:0,startPanX:0,startPanY:0,viewport,board};
  const st=panZoomCanvasState;
  const apply=()=>{
    board.style.transform=`translate(calc(-50% + ${st.panX}px), calc(-50% + ${st.panY}px)) scale(${st.scale})`;
  };
  st.apply=apply;
  const endDrag=()=>{
    if(!st.dragging)return;
    st.dragging=false;
    viewport.classList.remove('is-dragging');
  };
  viewport.addEventListener('wheel',(e)=>{
    e.preventDefault();
    _stopPanZoomAnim(st);
    const rect=viewport.getBoundingClientRect();
    const mx=e.clientX-rect.left-rect.width/2-st.panX;
    const my=e.clientY-rect.top-rect.height/2-st.panY;
    const prev=st.scale;
    const next=Math.min(2.5,Math.max(0.45,st.scale+(e.deltaY<0?.08:-.08)));
    if(next===prev)return;
    const ratio=next/prev;
    st.panX-=mx*(ratio-1);
    st.panY-=my*(ratio-1);
    st.scale=next;
    apply();
  },{passive:false});
  viewport.addEventListener('pointerdown',(e)=>{
    if(e.button!==0||e.target.closest(ignoreSelector))return;
    _stopPanZoomAnim(st);
    st.dragging=true;
    viewport.classList.add('is-dragging');
    st.startX=e.clientX;
    st.startY=e.clientY;
    st.startPanX=st.panX;
    st.startPanY=st.panY;
    viewport.setPointerCapture(e.pointerId);
  });
  viewport.addEventListener('pointermove',(e)=>{
    if(!st.dragging)return;
    st.panX=st.startPanX+(e.clientX-st.startX);
    st.panY=st.startPanY+(e.clientY-st.startY);
    apply();
  });
  viewport.addEventListener('pointerup',endDrag);
  viewport.addEventListener('pointercancel',endDrag);
  apply();
}
function initSolutionCanvas(){
  initPanZoomCanvas(
    document.getElementById('solutionCanvas'),
    document.getElementById('solutionBoard'),
    '.solution-action,.solution-toolbar,.solution-tool-btn,.solution-head'
  );
}
function initReuseCanvas(){
  initPanZoomCanvas(
    document.getElementById('reuseCanvasViewport'),
    document.getElementById('reuseCanvasBoard'),
    '.solution-toolbar,.solution-tool-btn,.reuse-canvas-pending-card,.reuse-canvas-req-card,.reuse-canvas-pending-upload,.reuse-canvas-req-upload'
  );
}
let solutionEffectTimer=null;
let solutionGenTimers=[];
let solutionGenCompleteStep=null;
let _styleTransferCtx=null;
function _isActiveReuseCanvasGen(){
  return state.page==='generate'
    &&state.generateLeftView==='reuse-canvas'
    &&!!_reuseReqCtx?.confirmed
    &&!_reuseReqCtx?.effectLoaded;
}
function _isSolutionGenCompleteInChat(){
  return aiMsgs.some(m=>m.role==='ai'&&String(m.html||'').includes('方案生成完成'));
}
function _flushSolutionGenComplete(){
  if(_isSolutionGenCompleteInChat())return;
  if(typeof solutionGenCompleteStep==='function')solutionGenCompleteStep();
}
function _clearSolutionGenTimers(){
  solutionGenTimers.forEach(t=>clearTimeout(t));
  solutionGenTimers=[];
}
function _aiGenResultImgHtml(sourceSrc){
  const src=sourceSrc||state.selectedImgSrc||'';
  const canvasIcon='https://gw.alicdn.com/imgextra/i1/O1CN01j5ehfq1GyWpCfM827_!!6000000000691-55-tps-10-10.svg';
  const sourceIcon='https://gw.alicdn.com/imgextra/i2/O1CN01fUJ8tL1S9U4YHXp9A_!!6000000002204-55-tps-10-10.svg';
  return `<div class="ai-result-img"><img src="${_reuseEffectImageSrc()}" alt="" loading="lazy"><div class="ai-result-img-actions"><button type="button" class="ai-result-tag" onclick="event.stopPropagation();goSolutionCanvas()"><img class="ai-result-tag-icon" src="${canvasIcon}" alt="" width="10" height="10" aria-hidden="true"><span>回到画布</span></button><button type="button" class="ai-result-tag" onclick="event.stopPropagation();onSourceFileClick(${JSON.stringify(src)})"><img class="ai-result-tag-icon" src="${sourceIcon}" alt="" width="10" height="10" aria-hidden="true"><span>源文件</span></button></div></div>`;
}
function _restoreOrRebuildReuseReqCtxForCanvas(){
  if(_reuseReqCtx?.confirmed){
    if(_inferReuseEffectLoadedFromMsgs())_reuseReqCtx.effectLoaded=true;
    return _reuseReqCtx;
  }
  if(state.currentProjectId){
    const p=projects.find(x=>x.id===state.currentProjectId);
    if(p?.reuseReqCtx?.confirmed){
      _restoreReuseReqCtx(p.reuseReqCtx);
      if(_inferReuseEffectLoadedFromMsgs())_reuseReqCtx.effectLoaded=true;
      return _reuseReqCtx;
    }
  }
  try{
    const raw=sessionStorage.getItem(DIR_VIEW_KEY);
    if(raw){
      const data=JSON.parse(raw);
      if(data.reuseReqCtx?.confirmed){
        _restoreReuseReqCtx(data.reuseReqCtx);
        if(_inferReuseEffectLoadedFromMsgs())_reuseReqCtx.effectLoaded=true;
        return _reuseReqCtx;
      }
    }
  }catch(e){}
  if(!_isSolutionGenCompleteInChat())return null;
  const picked=state.selectedImg!=null?homeImages.find(i=>i.id===state.selectedImg):null;
  const imgSrc=state.selectedImgSrc||(picked&&picked.src)||'';
  if(!imgSrc)return null;
  const sceneDesc=_ensureReuseSceneDesc();
  _reuseReqCtx={
    pending:false,
    confirmed:true,
    directGenerate:_hasTaobaoCoinReuseContext(),
    imgSrc,
    imgId:state.selectedImg,
    sceneDesc,
    reqText:sceneDesc,
    uploadSrc:'',
    uploadUrl:'',
    userUploaded:false,
    effectLoaded:true
  };
  state.aiCtx='solution';
  return _reuseReqCtx;
}
function _markReuseCanvasEffectLoaded(){
  requestAnimationFrame(()=>{
    const box=document.getElementById('reuseCanvasEffectLoad')||document.getElementById('solutionEffectLoad');
    if(box){
      box.classList.add('is-loaded');
      box.classList.remove('is-loading');
      _applyReuseCanvasLayout();
    }
  });
}
async function _openGenerateReuseCanvas(){
  if(!_restoreOrRebuildReuseReqCtxForCanvas())return false;
  state.page='generate';
  state.mainTab='generate';
  state.aiCtx='solution';
  _syncNavTabActive('generate');
  const prevView=state.generateLeftView||'hero';
  const prevTab=state.dirTab||0;
  if(prevView!=='reuse-canvas'){
    if(prevView!=='hero')_pushGenerateLeftView(prevView,prevTab);
    state.generateLeftView='reuse-canvas';
    state.dirResultsMode=false;
  }
  saveDirViewState();
  const el=document.getElementById('contentArea');
  if(el){
    el.classList.toggle('content--solution',false);
    el.classList.toggle('content--generate',true);
    el.classList.toggle('content--detail',false);
    el.classList.toggle('content--detail-results',false);
    el.classList.toggle('content--project',false);
    el.classList.toggle('content--collection',false);
    _syncGenerateLeftContentClasses(el);
    renderGenerateReuseCanvas(el);
    _markReuseCanvasEffectLoaded();
    return true;
  }
  await render();
  _markReuseCanvasEffectLoaded();
  return true;
}
function goSolutionCanvas(){
  if(!state.selectedImgSrc&&!state.selectedImg)return;
  if(_isGenerateContext()&&(_isSolutionGenCompleteInChat()||_reuseReqCtx?.confirmed)){
    _openGenerateReuseCanvas();
    return;
  }
  state.page='solution';
  state.aiCtx='solution';
  saveDirViewState();
  render().then(()=>{
    const box=document.getElementById('solutionEffectLoad');
    if(box)box.classList.add('is-loaded');
  });
}
let saveFlowToastTimer=null;
function onSourceFileClick(url){
  const src=url||state.selectedImgSrc;
  if(!src)return;
  showSaveFlowToast(src);
}
function showSaveFlowToast(url){
  const name=(String(url).split('/').pop()||'source.png').split('?')[0];
  let toast=document.getElementById('saveFlowToast');
  if(!toast){
    toast=document.createElement('div');
    toast.id='saveFlowToast';
    toast.className='save-flow-toast';
    document.body.appendChild(toast);
  }
  if(saveFlowToastTimer){clearTimeout(saveFlowToastTimer);saveFlowToastTimer=null;}
  const steps=['正在读取源文件…','正在写入本地…',`已保存 ${name}`];
  const render=(activeIdx)=>{
    toast.innerHTML=`<div class="save-flow-title">文件保存</div><div class="save-flow-steps">${steps.map((text,i)=>{
      const cls=i<activeIdx?'is-done':i===activeIdx?'is-active':'';
      const iconCls=i<activeIdx?'is-check':i===activeIdx?'is-loading':'';
      const iconInner=i<activeIdx?'✓':'';
      return `<div class="save-flow-step ${cls}"><span class="save-flow-step-icon ${iconCls}">${iconInner}</span><span>${text}</span></div>`;
    }).join('')}</div>`;
  };
  toast.classList.add('is-visible');
  render(0);
  setTimeout(()=>{
    render(1);
    downloadSourceFile(url);
  },500);
  setTimeout(()=>render(2),1100);
  saveFlowToastTimer=setTimeout(()=>{
    toast.classList.remove('is-visible');
    saveFlowToastTimer=null;
  },2800);
}
function downloadSourceFile(url){
  if(!url)return;
  const name=(String(url).split('/').pop()||'source.png').split('?')[0];
  fetch(url).then(r=>r.blob()).then(blob=>{
    const obj=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=obj;a.download=name;
    document.body.appendChild(a);a.click();a.remove();
    URL.revokeObjectURL(obj);
  }).catch(()=>{
    const a=document.createElement('a');
    a.href=url;a.download=name;a.target='_blank';
    document.body.appendChild(a);a.click();a.remove();
  });
}
function startSolutionGenDialog(leftSrc,opts={}){
  _clearSolutionGenTimers();
  if(solutionEffectTimer){clearTimeout(solutionEffectTimer);solutionEffectTimer=null;}
  state.aiCtx='solution';
  if(!opts.skipUserMsg)aiMsgs.push({role:'user',text:'复用灵感，生成互动方案'});
  const idx=aiMsgs.push({role:'ai',html:'<div class="ai-typing"><div class="dots"><span></span><span></span><span></span></div></div>'})-1;
  renderAI();
  aiScrollChat(true);
  const ICON=`<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="5.5" stroke="#FF6200" stroke-width="1.4"/><path d="M4.5 7h5M7 4.5V9.5" stroke="#FF6200" stroke-width="1.4" stroke-linecap="round"/></svg>`;
  const thumb=leftSrc?`<div class="ai-sec-img"><img src="${leftSrc}" alt="" loading="lazy"></div>`:'';
  const sceneLabel=_reuseSceneLabel();
  const sceneDesc=state.reuseSceneDesc||_reuseReqCtx?.sceneDesc||'';
  let acc='';
  const appendStep=(html)=>{
    const bubble=getAiBubble(idx);
    if(!bubble)return;
    bubble.querySelector('.ai-typing')?.remove();
    const wrap=document.createElement('div');
    wrap.innerHTML=html;
    const sec=wrap.firstElementChild;
    if(sec)bubble.appendChild(sec);
    acc+=html;
    bubble.dataset.lastHtml=acc;
    aiMsgs[idx]={role:'ai',html:acc};
    aiScrollChat(true);
    if(state.dirResultsMode)saveDirViewState();
  };
  solutionGenTimers.push(setTimeout(()=>{
    appendStep(`<div class="ai-sec"><div class="ai-sec-title">${ICON}开始复用灵感</div><div class="ai-sec-desc">已选中参考灵感，正在解析视觉风格、色彩层次与交互结构…</div>${thumb}</div>`);
  },600));
  solutionGenTimers.push(setTimeout(()=>{
    const adaptDesc=sceneDesc
      ?`正在将参考灵感融入「${sceneLabel}」场景，匹配你的需求目标与页面结构…`
      :`正在将盲盒签到玩法融入${sceneLabel}首页，匹配现有页面布局、弹层结构与动效节奏…`;
    appendStep(`<div class="ai-sec"><div class="ai-sec-title">${ICON}适配业务场景</div><div class="ai-sec-desc">${adaptDesc}</div></div>`);
  },1400));
  solutionGenTimers.push(setTimeout(()=>{
    appendStep(`<div class="ai-sec"><div class="ai-sec-title">${ICON}生成复用效果</div><div class="ai-sec-desc">AI 正在渲染复用效果图，请查看左侧画布预览。</div><div class="ai-gen-status"><div class="dots"><span></span><span></span><span></span></div>生成中…</div></div>`);
  },2200));
  solutionGenCompleteStep=()=>{
    const bubble=getAiBubble(idx);
    if(bubble)bubble.querySelectorAll('.ai-gen-status').forEach(el=>el.remove());
    const strip=document.createElement('div');
    strip.innerHTML=acc;
    strip.querySelectorAll('.ai-gen-status').forEach(el=>el.remove());
    acc=strip.innerHTML;
    appendStep(`<div class="ai-sec"><div class="ai-sec-title">${ICON}方案生成完成</div><div class="ai-sec-desc">灵感已成功适配为${sceneLabel}互动方案。左侧画布可对比源文件与复用效果，支持拖拽与缩放浏览。</div>${_aiGenResultImgHtml(leftSrc)}</div>`);
    if(_reuseReqCtx)_reuseReqCtx.effectLoaded=true;
    solutionGenCompleteStep=null;
    _bindAiChatScrollOnImages(getAiBubble(idx));
    requestAnimationFrame(()=>aiScrollChat());
    setTimeout(()=>aiScrollChat(),300);
    saveDirViewState();
  };
  initSolutionEffectLoad(_solutionEffectLoadId());
  if(state.dirResultsMode)saveDirViewState();
}
function _styleTransferUploadPlaceholderSvg(){
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`;
}
function _styleTransferUploadHtml(){
  const ph=`<div class="ai-style-upload-placeholder" id="aiStyleUploadPlaceholder">${_styleTransferUploadPlaceholderSvg()}</div>`;
  const mask=`<span class="ai-style-upload-mask">${_styleTransferUploadPlaceholderSvg()}<span>更换</span></span>`;
  return `<div class="ai-style-upload" id="aiStyleUpload">
    <input type="file" id="aiStyleFileInput" class="ai-style-upload-input" accept="image/png,image/jpeg,image/jpg,image/webp,image/gif" onchange="onStyleTransferFileSelect(event)">
    <div class="ai-style-upload-field" id="aiStyleUploadField">
      <label class="ai-style-upload-preview is-empty" for="aiStyleFileInput" id="aiStyleUploadLabel">${ph}<img id="aiStylePreviewImg" src="" alt="需求原图">${mask}</label>
      <textarea id="aiStyleDesc" placeholder="补充描述（可选）">${STYLE_TRANSFER_DEFAULT_DESC}</textarea>
    </div>
    <button type="button" class="ai-btn-full" id="aiStyleConfirmBtn" onclick="confirmStyleTransferUpload()" disabled>确定</button>
  </div>`;
}
function triggerStyleTransferUpload(){
  document.getElementById('aiStyleFileInput')?.click();
}
function _applyStyleTransferUserContentStyle(){
  document.getElementById('aiStyleUpload')?.classList.add('is-user-content');
  document.getElementById('aiStyleUploadField')?.classList.add('is-user-content');
}
function _applyStyleTransferFile(file){
  if(!file||!String(file.type||'').startsWith('image/'))return;
  if(_styleTransferCtx?.uploadUrl)URL.revokeObjectURL(_styleTransferCtx.uploadUrl);
  const url=URL.createObjectURL(file);
  if(_styleTransferCtx){
    _styleTransferCtx.uploadUrl=url;
    _styleTransferCtx.uploadSrc=url;
    _styleTransferCtx.userUploaded=true;
  }
  const img=document.getElementById('aiStylePreviewImg');
  const label=document.getElementById('aiStyleUploadLabel');
  if(img)img.src=url;
  if(label){
    label.classList.add('has-image');
    label.classList.remove('is-empty');
  }
  _applyStyleTransferUserContentStyle();
  const btn=document.getElementById('aiStyleConfirmBtn');
  if(btn)btn.removeAttribute('disabled');
  _syncStyleTransferUploadToCanvas(url,{thumbOnly:true});
}
function onStyleTransferFileSelect(e){
  const file=e.target.files&&e.target.files[0];
  if(file)_applyStyleTransferFile(file);
}
function bindStyleTransferUpload(){
  const field=document.getElementById('aiStyleUploadField');
  const label=document.getElementById('aiStyleUploadLabel');
  if(!field||field.dataset.bound)return;
  field.dataset.bound='1';
  const onDrag=(active)=>{
    field.classList.toggle('is-drag',active);
    if(label)label.classList.toggle('is-drag',active);
  };
  field.addEventListener('dragenter',e=>{e.preventDefault();onDrag(true);});
  field.addEventListener('dragover',e=>{e.preventDefault();onDrag(true);});
  field.addEventListener('dragleave',e=>{e.preventDefault();onDrag(false);});
  field.addEventListener('drop',e=>{
    e.preventDefault();
    onDrag(false);
    const file=e.dataTransfer?.files?.[0];
    if(file)_applyStyleTransferFile(file);
  });
  const previewImg=document.getElementById('aiStylePreviewImg');
  if(previewImg?.getAttribute('src'))_applyStyleTransferUserContentStyle();
}
function getStyleTransferUploadSrc(){
  return _styleTransferCtx?.uploadSrc||document.getElementById('aiStylePreviewImg')?.getAttribute('src')||STYLE_TRANSFER_SOURCE;
}
function _syncStyleTransferUploadToCanvas(src,{thumbOnly=false}={}){
  const reqThumbWrap=document.getElementById('solutionReqThumb');
  const reqThumb=document.getElementById('solutionReqThumbImg');
  const blurImg=document.querySelector('#solutionEffectLoad .solution-effect-blur');
  if(reqThumbWrap){
    reqThumbWrap.classList.toggle('is-empty',!src);
    const ph=reqThumbWrap.querySelector('.solution-req-thumb-placeholder');
    if(ph)ph.style.display=src?'none':'';
  }
  if(reqThumb&&src)reqThumb.src=src;
  if(!thumbOnly&&blurImg&&src)blurImg.src=src;
}
function _showStyleTransferEffectCol(){
  document.getElementById('solutionEffectCol')?.classList.remove('is-pending');
  document.getElementById('solutionEffectConnector')?.classList.remove('is-pending');
  const card=document.getElementById('solutionReqCard');
  if(card){
    card.classList.remove('is-pending');
    card.classList.add('is-visible');
  }
}
function startStyleTransferGenDialog(styleRefSrc){
  _clearSolutionGenTimers();
  if(solutionEffectTimer){clearTimeout(solutionEffectTimer);solutionEffectTimer=null;}
  state.aiCtx='solution';
  aiMsgs.push({role:'user',text:'复用灵感，生成方案'});
  const idx=aiMsgs.push({role:'ai',html:'<div class="ai-typing"><div class="dots"><span></span><span></span><span></span></div></div>'})-1;
  renderAI();
  aiScrollChat(true);
  const ICON=`<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="5.5" stroke="#FF6200" stroke-width="1.4"/><path d="M4.5 7h5M7 4.5V9.5" stroke="#FF6200" stroke-width="1.4" stroke-linecap="round"/></svg>`;
  let acc='';
  const appendStep=(html)=>{
    const bubble=getAiBubble(idx);
    if(!bubble)return;
    bubble.querySelector('.ai-typing')?.remove();
    const wrap=document.createElement('div');
    wrap.innerHTML=html;
    const sec=wrap.firstElementChild;
    if(sec)bubble.appendChild(sec);
    acc+=html;
    bubble.dataset.lastHtml=acc;
    aiMsgs[idx]={role:'ai',html:acc};
    aiScrollChat(true);
    saveDirViewState();
  };
  _styleTransferCtx={idx,appendStep,pending:true,styleRefSrc,uploadSrc:'',userUploaded:false};
  solutionGenTimers.push(_deferAi(()=>{
    appendStep(`<div class="ai-sec"><div class="ai-sec-title">${ICON}收到你的复用需求</div><div class="ai-sec-desc">已选中风格参考图。请确认需求原图，并补充你的风格替换描述。</div><div class="ai-sec-img"><img src="${styleRefSrc||''}" alt="" loading="lazy"></div></div>`);
  },600));
  solutionGenTimers.push(_deferAi(()=>{
    appendStep(`<div class="ai-sec"><div class="ai-sec-title">${ICON}上传需求原图</div><div class="ai-sec-desc">请上传你的需求原图，确认无误后补充描述并点击确定开始生成。</div>${_styleTransferUploadHtml()}</div>`);
    requestAnimationFrame(()=>bindStyleTransferUpload());
  },1300));
}
function confirmStyleTransferUpload(){
  if(!_styleTransferCtx||!_styleTransferCtx.pending)return;
  if(!_styleTransferCtx.userUploaded){
    triggerStyleTransferUpload();
    return;
  }
  _styleTransferCtx.pending=false;
  const uploadSrc=getStyleTransferUploadSrc();
  const desc=(document.getElementById('aiStyleDesc')?.value||'').trim()||STYLE_TRANSFER_DEFAULT_DESC;
  const btn=document.getElementById('aiStyleConfirmBtn');
  if(btn)btn.setAttribute('disabled','');
  document.getElementById('aiStyleFileInput')?.setAttribute('disabled','');
  document.getElementById('aiStyleUpload')?.classList.add('is-confirmed');
  const descEl=document.getElementById('aiStyleDesc');
  if(descEl)descEl.setAttribute('readonly','');
  aiScrollChat(true);
  const reqText=document.getElementById('solutionReqText');
  if(reqText)reqText.textContent=desc;
  _showStyleTransferEffectCol();
  _syncStyleTransferUploadToCanvas(uploadSrc);
  const card=document.getElementById('solutionReqCard');
  if(card)card.classList.add('is-visible');
  const {idx,appendStep}= _styleTransferCtx;
  const ICON=`<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="5.5" stroke="#FF6200" stroke-width="1.4"/><path d="M4.5 7h5M7 4.5V9.5" stroke="#FF6200" stroke-width="1.4" stroke-linecap="round"/></svg>`;
  const thumb=`<div class="ai-sec-img"><img src="${uploadSrc}" alt="" loading="lazy"></div>`;
  solutionGenTimers.push(_deferAi(()=>{
    appendStep(`<div class="ai-sec"><div class="ai-sec-title">${ICON}需求分析完成</div><div class="ai-sec-desc">已理解你的需求：将原海报替换为参考图的日系治愈风格，保留主体构图与 picnic 场景。</div>${thumb}</div>`);
  },500));
  solutionGenTimers.push(_deferAi(()=>{
    appendStep(`<div class="ai-sec"><div class="ai-sec-title">${ICON}正在生成效果图</div><div class="ai-sec-desc">AI 正在将需求原图转译为参考风格，请查看画布中的生成进度。</div><div class="ai-gen-status"><div class="dots"><span></span><span></span><span></span></div>生成中…</div></div>`);
  },1400));
  solutionGenCompleteStep=()=>{
    const bubble=getAiBubble(idx);
    if(bubble)bubble.querySelectorAll('.ai-gen-status').forEach(el=>el.remove());
    appendStep(`<div class="ai-sec"><div class="ai-sec-title">${ICON}方案生成完成</div><div class="ai-sec-desc">风格替换已完成。左侧为风格参考，中间为需求输入，右侧为生成结果，支持拖拽与缩放浏览。</div><div class="ai-sec-img"><img src="${_repoSrc(STYLE_TRANSFER_RESULT)}" alt="" loading="lazy"></div></div>`);
    solutionGenCompleteStep=null;
    _bindAiChatScrollOnImages(getAiBubble(idx));
    requestAnimationFrame(()=>aiScrollChat());
    setTimeout(()=>aiScrollChat(),300);
  };
  initSolutionEffectLoad(_solutionEffectLoadId());
  saveDirViewState();
}
function initSolutionEffectLoad(boxId='solutionEffectLoad'){
  if(solutionEffectTimer){clearTimeout(solutionEffectTimer);solutionEffectTimer=null;}
  const box=document.getElementById(boxId);
  if(!box)return;
  box.classList.remove('is-loaded');
  box.classList.add('is-loading');
  _refreshImgSrc(box.querySelector('.solution-effect-blur'));
  const finalImg=box.querySelector('.solution-effect-final');
  _refreshImgSrc(finalImg);
  if(finalImg&&!finalImg.complete) finalImg.loading='eager';
  solutionEffectTimer=setTimeout(()=>{
    box.classList.add('is-loaded');
    box.classList.remove('is-loading');
    solutionEffectTimer=null;
    _applyReuseCanvasLayout();
    _flushSolutionGenComplete();
  },3000);
}
function renderEditor(el,from){
  state.aiCtx='editor';
  el.innerHTML=`
    <div class="editor fade-in">
      <div class="editor-head">
        <div class="editor-head-l">
          <button class="back-btn" onclick="${from==='home'?'goResults()':'goDetailResults()'}" style="margin:0"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg></button>
          <span class="editor-title">淘金币0526项目</span>
        </div>
        <div class="editor-btns">
          <button class="ebtn gray">撤销</button><button class="ebtn gray">重做</button><button class="ebtn orange">保存到画板</button><button class="ebtn orange">生成方案</button>
        </div>
      </div>
      <div class="editor-body">
        <div class="ebox"><img src="https://images.unsplash.com/photo-1612036782180-6f0b6cd846fe?w=600&h=500&fit=crop" alt="原图"><span class="ebox-label">原图</span></div>
        <div class="e-arrow"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M12 5l7 7-7 7"/></svg></div>
        <div class="ebox"><img src="https://images.unsplash.com/photo-1558618666-fcd25c85f82e?w=600&h=500&fit=crop" alt="复用效果"><span class="ebox-label">AI复用效果</span></div>
      </div>
      <div class="editor-foot">
        <div class="etool active" title="裁剪"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/></svg></div>
        <div class="etool" title="文字"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7V4h16v3M9 20h6M12 4v16"/></svg></div>
        <div class="etool" title="箭头"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M12 5l7 7-7 7"/></svg></div>
        <div class="etool" title="框选"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/></svg></div>
        <div class="etool" title="放大镜"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg></div>
      </div>
    </div>`;
}
const DETAIL_HINTS=[
  '同样的风格下，比这个图更具视觉美感的图',
  '将这个设计应用到我的项目中',
  '我要生成类似风格的页面'
];
function _buildAiImgsModule(onClick,...srcs){
  const slots=Array.from({length:3},(_,i)=>srcs[i]||'');
  const thumbs=slots.map(s=>s
    ?`<div class="thumb"><img src="${s}" loading="lazy" onerror="this.parentElement.classList.add('is-empty');this.remove()"/></div>`
    :`<div class="thumb is-empty"></div>`).join('');
  const arrow=typeof v3Icon==='function'?`<span class="ai-btn-full-icon" aria-hidden="true">${v3Icon('arrowLeft','#11192D')}</span>`:'';
  return `<div class="ai-imgs-module ai-enter"><div class="ai-sec-imgs">${thumbs}</div><button type="button" class="ai-btn-full ai-btn-full--with-icon" onclick="event.stopPropagation();${onClick}">${arrow}<span>查看全部设计灵感</span></button></div>`;
}
function _buildChristmasSearchSkillsHtml(){
  const searchIcon=typeof v3Icon==='function'?v3Icon('search','#7C889C'):'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#7C889C" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>';
  return `<div class="ai-christmas-skills">${searchIcon}<span class="ai-christmas-skills-label">灵感搜索</span><span class="ai-christmas-skills-tag">Skills</span></div>`;
}
function _buildChristmasImgsModule(){
  const srcs=_buildRepoSrcs(CHRISTMAS_REPO).slice(0,3);
  const slots=Array.from({length:3},(_,i)=>srcs[i]||'');
  const thumbs=slots.map(s=>s
    ?`<div class="thumb"><img src="${s}" loading="lazy" onerror="this.parentElement.classList.add('is-empty');this.remove()"/></div>`
    :`<div class="thumb is-empty"></div>`).join('');
  const backIcon=typeof v3Icon==='function'?`<span class="ai-more-ref-btn-icon" aria-hidden="true">${v3Icon('arrowLeft','#11192D')}</span>`:'';
  return `<div class="ai-imgs-module ai-enter ai-imgs-module--christmas"><div class="ai-sec-imgs">${thumbs}</div><button type="button" class="ai-more-ref-btn" onclick="event.stopPropagation();goChristmasGallery()">${backIcon}<span>更多参考</span></button></div>`;
}
function _buildChristmasFollowupsHtml(){
  const items=['圣诞新中式高级感品牌海报','圣诞酸性设计风格海报！','圣诞电商场景礼遇情绪海报'];
  return `<div class="ai-christmas-followups"><div class="ai-christmas-followups-label">你可能想继续找：</div>${items.map(t=>`<button type="button" class="ai-christmas-followup-item" data-prompt="${_escHtml(t)}" onclick="useChristmasFollowup(this.dataset.prompt)"><span class="generate-prompt-dot-wrap" aria-hidden="true"><span class="generate-prompt-dot"></span></span><span class="ai-christmas-followup-text">${_escHtml(t)}</span></button>`).join('')}</div>`;
}
function _christmasAiReplyHtml(){
  return `${_buildChristmasSearchSkillsHtml()}<p class="ai-christmas-lead">小菜一碟！我来为你找高质量的圣诞节海报参考</p><p class="ai-christmas-desc">我为你找到了一些高质量的圣诞节海报设计参考。<br>这些作品侧重于简洁、精致且富有国际化气息的扁平化视觉表达，去除了传统节日海报中容易出现的繁冗装饰，更加注重排版与色彩的张力：</p>`;
}
function useChristmasFollowup(text){
  const input=document.getElementById('aiInput');
  if(input)input.value=text;
  sendMsg();
}
async function goChristmasGallery(){
  await setGenerateLeftPanel('christmas');
}
function _defaultAiHintsHtml(){
  return INSPIRE_V3.copy.aiHints.map(t=>`<div class="ai-hint" onclick="useHint(this)">${t}</div>`).join('');
}
function _detailAiHintsHtml(){
  return DETAIL_HINTS.map((t,i)=>{
    if(detailUsedHints.has(i))return '';
    return `<div class="ai-hint" onclick="useHint(this)" data-hint-idx="${i}">${t}</div>`;
  }).join('');
}
function _syncAiHints(){
  const hints=document.getElementById('aiQuickHints');
  if(!hints)return;
  if((state.page==='detail'||state.page==='detail-results')&&aiMsgs.some(m=>m.role==='user'&&m.text===DETAIL_HINTS[0]))detailUsedHints.add(0);
  hints.innerHTML=state.page==='detail'||state.page==='detail-results'?_detailAiHintsHtml():_defaultAiHintsHtml();
}
let detailDialogImg=null;
function startDetailDialog(){
  if(aiMsgs.some(m=>m.role==='ai'&&String(m.html||m.text||'').includes('小灵忍不住')))return;
  detailDialogImg=state.selectedImg;
  state.aiCtx='detail';
  const idx=aiMsgs.push({role:'ai',html:'<div class="ai-typing"><div class="dots"><span></span><span></span><span></span></div></div>'})-1;
  renderAI();
  aiScrollChat(true);
  const analysisBody='<div class="detail-ai-head">嗯，小灵忍不住帮你分析一下！</div><div class="detail-ai-body">选中这张图，不得不说你还是有两下子的！<br>· 好在哪儿：用极简构图和像素风，把地域感、品牌感和情绪氛围控制得刚刚好。<br>· 如何抄袭：先抄"画面骨架"，再抄"情绪方法"和色彩逻辑、排版气质，转译成自己的业务。</div>';
  const expandHtml='<span class="detail-ai-expand">让小灵展开说说 <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6"/></svg></span>';
  _deferAi(()=>replyWithTypewriter(idx,analysisBody,500,expandHtml),400);
}
function switchDetailTab(tab){
  state.detailTab=tab;
  render();
}
function renderDetail(el){
  state.aiCtx='detail';
  _syncAiHints();
  const heroSrc=_repoSrc(DETAIL_HERO_SRC);
  detailRelated=_buildRepo('detail-series','同系列');
  detailSimilar=_buildRepo('detail-similar','相似灵感');
  const tab=state.detailTab||0;
  const list=tab===0?detailRelated:detailSimilar;
  const heartIcon=`<img src="icons-v3/heart.svg" alt="" width="18" height="18">`;
  const starIcon=`<img src="images-v3/star.svg" alt="" width="18" height="18">`;
  el.innerHTML=`
    <div class="detail-page">
      <div class="detail-body">
        <div class="detail-upper">
          <div class="detail-showcase">
            <button type="button" class="solution-back detail-page-back" onclick="goHome()" aria-label="返回">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>
            </button>
            <div class="detail-main"><img src="${heroSrc}" alt="海报设计图"></div>
          </div>
          <div class="detail-side">
            <div class="detail-side-actions">
              <button type="button" class="detail-stat-btn">${heartIcon}<span class="detail-stat-num">120</span></button>
              <button type="button" class="detail-stat-btn">${starIcon}<span class="detail-stat-num">120</span></button>
              <button type="button" class="detail-side-more" aria-label="更多"><img src="icons-v3/More.svg" alt="" width="20" height="20"></button>
            </div>
            <div class="detail-side-title">海报设计图</div>
            <div class="detail-side-source">来自 PINTREST</div>
            <div class="detail-side-tags">
              <span class="detail-tag expert"><span class="avatar" aria-hidden="true"></span>专家推荐</span>
              <span class="detail-tag">互动设计</span>
              <span class="detail-tag">签到玩法</span>
              <span class="detail-tag">信息化设计</span>
              <span class="detail-tag">引导转化</span>
            </div>
            <div class="detail-comments-title">同学们咋说</div>
            <div class="detail-comment">
              <img class="detail-comment-avatar" src="images-v3/expert-avatar.png" alt="">
              <div class="detail-comment-body"><span class="detail-comment-name">奇维</span>颇具浪漫主义气质</div>
            </div>
            <div class="detail-comment">
              <img class="detail-comment-avatar" src="images-v3/ruye-avatar.png" alt="">
              <div class="detail-comment-body"><span class="detail-comment-name">入也</span>这张图挺好的</div>
            </div>
            <input type="text" class="detail-comment-input" placeholder="说说你的想法...">
          </div>
        </div>
        <div class="detail-rec">
          <div class="detail-tab-bar">
            <button type="button" class="detail-tab${tab===0?' active':''}" onclick="switchDetailTab(0)">同系列灵感 · 20</button>
            <button type="button" class="detail-tab${tab===1?' active':''}" onclick="switchDetailTab(1)">相似灵感 · 20</button>
          </div>
          <div class="img-grid detail-rec-grid">
            ${list.map(r=>`<div class="img-card" onclick="goDetail(${r.id})"><div class="pic"><img src="${r.src}" alt="" loading="lazy"></div></div>`).join('')}
          </div>
        </div>
      </div>
    </div>`;
}
function renderDetailResults(el){
  state.aiCtx='detail-results';
  _syncAiHints();
  detailSimilar=_buildRepo('detail-similar','相似灵感');
  const heroSrc=_repoSrc(DETAIL_HERO_SRC);
  const hoverHtml=(idx,id)=>_dirHoverHtml(idx,id,'goReuseFromDetailResults');
  el.innerHTML=`
    <div class="detail-results-page">
      <div class="detail-results-sticky">
        <div class="detail-results-toolbar">
          <button type="button" class="solution-back" onclick="goDetail()" aria-label="返回">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>
          </button>
          <div class="cat-bar detail-results-cats">
            <span class="cat-pill active" onclick="setCat(this)">最新</span>
            <span class="cat-pill" onclick="setCat(this)">创意传播</span>
            <span class="cat-pill" onclick="setCat(this)">案例来源</span>
            <span class="cat-pill" onclick="setCat(this)">海报KV</span>
            <span class="cat-pill" onclick="setCat(this)">页面节点</span>
            <span class="cat-pill" onclick="setCat(this)">组件功能</span>
            <span class="cat-pill" onclick="setCat(this)">动效场景</span>
            <span class="cat-pill" onclick="setCat(this)">扁平矢量</span>
          </div>
          <div class="search-wrap detail-results-search">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
            <input type="text" placeholder="搜索灵感" id="searchInput">
          </div>
        </div>
      </div>
      <div class="img-grid detail-results-grid" data-cols="5">
        <div class="img-card detail-results-hero">
          <div class="pic"><img src="${heroSrc}" alt="海报设计图" loading="lazy"></div>
        </div>
        ${detailSimilar.map((img,idx)=>`
          <div class="img-card" onclick="goReuseFromDetailResults(${img.id})">
            <div class="pic"><img src="${img.src}" alt="" loading="lazy">${hoverHtml(idx,img.id)}${idx===0?'<div class="expert-badge"><img class="avatar" src="images-v3/expert-avatar.png" alt=""><span class="label">专家精选</span></div>':''}</div>
          </div>
        `).join('')}
      </div>
    </div>`;
  bindStickyFilter(el);
}
const aiTypedState=new WeakMap();
function aiTextState(node){if(!aiTypedState.has(node))aiTypedState.set(node,{len:0,full:''});return aiTypedState.get(node);}
function _aiChatScrollTop(el){
  return Math.max(0,el.scrollHeight-el.clientHeight);
}
function _bindAiChatScrollOnImages(root){
  const el=root||document.getElementById('aiChat');
  if(!el)return;
  el.querySelectorAll('img').forEach(img=>{
    if(img.dataset.scrollBound)return;
    if(img.complete)return;
    img.dataset.scrollBound='1';
    img.addEventListener('load',()=>aiScrollChat(),{once:true});
    img.addEventListener('error',()=>aiScrollChat(),{once:true});
  });
}
function aiScrollChat(smooth){
  const el=document.getElementById('aiChat');
  if(!el)return;
  const settle=()=>{el.scrollTop=_aiChatScrollTop(el);};
  const top=_aiChatScrollTop(el);
  if(smooth)el.scrollTo({top,behavior:'smooth'});
  else el.scrollTop=top;
  requestAnimationFrame(settle);
  [50,150,350,700].forEach(ms=>setTimeout(settle,ms));
}
function getAiBubble(idx){const row=document.getElementById('aiChat')?.children[idx];return row?row.querySelector('.ai-bubble'):null;}
function typeNewTextIn(root,done){
  if(aiTypeTimer){clearTimeout(aiTypeTimer);aiTypeTimer=null;}
  const bubble=root&&(root.classList?.contains('ai-bubble')?root:root.closest?.('.ai-bubble')||root);
  if(!bubble){done&&done();return;}
  bubble.querySelector('.ai-typing')?.remove();
  const queue=[];
  const walk=(node)=>{
    if(node.nodeType===Node.TEXT_NODE){
      const full=node.textContent;
      if(!full||!full.trim())return;
      const st=aiTextState(node);
      if(st.full!==full){st.full=full;st.len=0;}
      if(st.len>=full.length)return;
      node.textContent=full.slice(0,st.len);
      queue.push({node,full,len:st.len});
    }else if(node.nodeType===Node.ELEMENT_NODE){
      const tag=node.tagName;
      if(tag==='SCRIPT'||tag==='STYLE'||tag==='SVG'||tag==='IMG'||node.classList?.contains('ai-typing'))return;
      Array.from(node.childNodes).forEach(walk);
    }
  };
  walk(root||bubble);
  if(!queue.length){done&&done();return;}
  const tick=()=>{
    if(!queue.length){aiScrollChat();done&&done();return;}
    const item=queue[0];
    const burst=Math.random()<.22?2+(Math.random()<.35?1:0):1;
    item.len=Math.min(item.len+burst,item.full.length);
    item.node.textContent=item.full.slice(0,item.len);
    aiTextState(item.node).len=item.len;
    if(item.len>=item.full.length)queue.shift();
    aiScrollChat();
    aiTypeTimer=setTimeout(tick,item.len>=item.full.length?40+Math.random()*30:10+Math.random()*22);
  };
  tick();
}
function replyWithTypewriter(idx,html,wait=700,appendHtml=''){
  aiMsgs[idx]={role:'ai',html:'<div class="ai-typing"><div class="dots"><span></span><span></span><span></span></div></div>'};
  renderAI();
  _deferAi(()=>{
    aiMsgs[idx]={role:'ai',html};
    renderAI();
    typeNewTextIn(getAiBubble(idx),()=>{
      if(!appendHtml)return;
      const bubble=getAiBubble(idx);
      if(!bubble)return;
      bubble.insertAdjacentHTML('beforeend',appendHtml);
      aiMsgs[idx].html=bubble.innerHTML;
      bubble.dataset.lastHtml=aiMsgs[idx].html;
      aiScrollChat();
    });
  },wait);
}
function renderGenerate(el){
  if(state.generateLeftView==='reuse-canvas'){
    renderGenerateReuseCanvas(el);
    return;
  }
  if(state.generateLeftView!=='hero'){_renderGenerateLeft(el);return;}
  renderGenerateHero(el);
}
function exitDirResults(){
  if(_isGenerateContext()){closeGenerateLeftPanel();return;}
  state.dirResultsMode=false;
  state.generateLeftView='hero';
  state.homeGridRepo=null;
  saveDirViewState();
  goHome();
}
function renderGeneratePanel(){
  const panel=document.getElementById('generatePanel');
  if(!panel)return;
  const g=INSPIRE_V3.generate;
  const skillsHtml=g.skills.map((s,i)=>{
    const icon=typeof v3Icon==='function'?v3Icon(s.icon,s.color):'';
    return `<button type="button" class="generate-skill-pill" onclick="useGenerateSkill(this)" data-skill-idx="${i}">${icon}${s.label}</button>`;
  }).join('');
  const promptsHtml=INSPIRE_V3.copy.aiHints.map((p,i)=>
    `<button type="button" class="generate-prompt-item" onclick="useGeneratePrompt(this)" data-prompt-idx="${i}"><span class="generate-prompt-dot-wrap" aria-hidden="true"><span class="generate-prompt-dot"></span></span><span class="generate-prompt-text">${p}</span></button>`
  ).join('');
  panel.innerHTML=`<div class="generate-panel-head"><span class="generate-panel-title">${g.panelTitle}</span><button type="button" class="generate-panel-history" aria-label="历史对话" onclick="toggleChatHistory()">${typeof v3Icon==='function'?v3Icon('time','#11192D'):''}</button></div><div class="generate-panel-body"><div class="generate-panel-middle"><div class="generate-skills-section"><div class="generate-skills-label">${g.skillsLabel}</div><div class="generate-skills-wrap">${skillsHtml}</div></div></div></div><div class="generate-prompts">${promptsHtml}</div>`;
  const histBtn=panel.querySelector('.generate-panel-history');
  if(histBtn&&!histBtn.dataset.bound){histBtn.dataset.bound='1';}
}
function sendGeneratePrompt(text){
  const input=document.getElementById('aiInput');
  if(input)input.value=text;
  sendMsg();
}
function useGenerateSkill(el){
  const idx=+el.dataset.skillIdx;
  const skill=INSPIRE_V3.generate.skills[idx];
  if(!skill||!skill.prompt)return;
  sendGeneratePrompt(skill.prompt);
}
function useGeneratePrompt(el){
  const idx=+el.dataset.promptIdx;
  const text=INSPIRE_V3.copy.aiHints[idx];
  if(!text)return;
  sendGeneratePrompt(text);
}
let generatePhCycleTimer=null;
function _stopGeneratePlaceholderCycle(){
  if(generatePhCycleTimer){clearTimeout(generatePhCycleTimer);generatePhCycleTimer=null;}
}
function _clearGeneratePlaceholderOverlay(){
  const overlay=document.getElementById('aiInputPhCycle');
  const textEl=document.getElementById('aiInputPhText');
  if(overlay)overlay.classList.remove('is-active');
  if(textEl)textEl.textContent='';
}
function _setGeneratePlaceholderText(text){
  const textEl=document.getElementById('aiInputPhText');
  if(textEl)textEl.textContent=text;
}
function _generatePlaceholderPhrases(){
  const g=INSPIRE_V3.generate;
  if(Array.isArray(g.inputPlaceholderCycle)&&g.inputPlaceholderCycle.length)return g.inputPlaceholderCycle;
  if(g.inputPlaceholder)return [g.inputPlaceholder];
  return [];
}
function _generatePlaceholderPrefix(){
  return INSPIRE_V3.generate.inputPlaceholderPrefix||'我要';
}
function _generatePlaceholderSuffix(phrase,prefix){
  return phrase.startsWith(prefix)?phrase.slice(prefix.length):phrase;
}
function _syncGeneratePlaceholderCycle(){
  _stopGeneratePlaceholderCycle();
  const input=document.getElementById('aiInput');
  const overlay=document.getElementById('aiInputPhCycle');
  const phrases=_generatePlaceholderPhrases();
  const prefix=_generatePlaceholderPrefix();
  const shouldRun=state.page==='generate'&&!aiMsgs.length&&input&&!input.value.trim()&&document.activeElement!==input&&phrases.length;
  if(!overlay||!input||!shouldRun){
    _clearGeneratePlaceholderOverlay();
    return;
  }
  input.placeholder='';
  overlay.classList.add('is-active');
  let phraseIdx=0;
  let charIdx=0;
  let deleting=false;
  const TYPE_MS=85;
  const DELETE_MS=45;
  const HOLD_MS=1800;
  const BETWEEN_MS=400;
  const renderText=(suffixPart)=>{_setGeneratePlaceholderText(prefix+suffixPart);};
  const tick=()=>{
    if(state.page!=='generate'||aiMsgs.length||input.value.trim()||document.activeElement===input){
      _stopGeneratePlaceholderCycle();
      _clearGeneratePlaceholderOverlay();
      return;
    }
    const suffix=_generatePlaceholderSuffix(phrases[phraseIdx%phrases.length],prefix);
    if(!deleting){
      charIdx++;
      renderText(suffix.slice(0,charIdx));
      if(charIdx>=suffix.length)generatePhCycleTimer=setTimeout(()=>{deleting=true;tick();},HOLD_MS);
      else generatePhCycleTimer=setTimeout(tick,TYPE_MS);
    }else{
      charIdx--;
      renderText(suffix.slice(0,charIdx));
      if(charIdx<=0){
        deleting=false;
        phraseIdx=(phraseIdx+1)%phrases.length;
        renderText('');
        generatePhCycleTimer=setTimeout(tick,BETWEEN_MS);
      }else generatePhCycleTimer=setTimeout(tick,DELETE_MS);
    }
  };
  renderText('');
  tick();
}
function _bindGeneratePlaceholderCycle(){
  const input=document.getElementById('aiInput');
  if(!input||input.dataset.phCycleBound)return;
  input.dataset.phCycleBound='1';
  input.addEventListener('focus',()=>{
    _stopGeneratePlaceholderCycle();
    _clearGeneratePlaceholderOverlay();
  });
  input.addEventListener('blur',()=>{
    if(_isGenerateContext()&&!aiMsgs.length&&!input.value.trim())_syncGeneratePlaceholderCycle();
  });
  input.addEventListener('input',()=>{
    if(input.value.trim()){
      _stopGeneratePlaceholderCycle();
      _clearGeneratePlaceholderOverlay();
    }else if(_isGenerateContext()&&!aiMsgs.length&&document.activeElement!==input){
      _syncGeneratePlaceholderCycle();
    }
  });
}
// ═══════════════════════════════════════
// 5. AI 对话
// ═══════════════════════════════════════
function renderAI(){
  const el=document.getElementById('aiChat');
  const hints=document.getElementById('aiQuickHints');
  const input=document.getElementById('aiInput');
  const generatePanel=document.getElementById('generatePanel');
  const isGenerate=state.page==='generate';
  const isHome=state.page==='home';
  if(isHome){
    if(el)el.innerHTML='';
    if(hints)hints.style.display='none';
    if(generatePanel)generatePanel.style.display='none';
    _stopGeneratePlaceholderCycle();
    _clearGeneratePlaceholderOverlay();
    if(input)input.placeholder=INSPIRE_V3.copy.aiPlaceholder;
    _syncHomeAiLayout();
    _syncChatHead();
    return;
  }
  if(isGenerate){
    if(hints)hints.style.display='none';
    if(generatePanel)generatePanel.style.display=aiMsgs.length?'none':'flex';
    if(!aiMsgs.length){
      if(el)el.innerHTML='';
      renderGeneratePanel();
      if(input)input.placeholder='';
      _syncGeneratePlaceholderCycle();
      _syncHomeAiLayout();
      return;
    }
    _stopGeneratePlaceholderCycle();
    _clearGeneratePlaceholderOverlay();
    if(input)input.placeholder=INSPIRE_V3.copy.aiPlaceholder;
  }else{
    _stopGeneratePlaceholderCycle();
    _clearGeneratePlaceholderOverlay();
    if(input)input.placeholder=INSPIRE_V3.copy.aiPlaceholder;
  }
  if(aiChatForceRebuild&&el){
    el.innerHTML='';
    aiChatForceRebuild=false;
  }
  if(!isGenerate){
    if(hints){
      if(state.page==='detail'||state.page==='detail-results'){
        hints.style.display='';
        _syncAiHints();
      }else{
        hints.style.display=aiMsgs.length?'none':'';
      }
    }
  }
  if(!aiMsgs.length){
    if(el)el.innerHTML='';
    _syncHomeAiLayout();
    return;
  }
  const existing=el.children;
  for(let i=0;i<aiMsgs.length;i++){
    const m=aiMsgs[i];const html=m.html||m.text;
    if(existing[i]){
      const node=existing[i];
      node.className='ai-msg '+m.role;
      const bubble=node.querySelector('.ai-bubble');
      const last=bubble.dataset.lastHtml||'';
      if(last && html.startsWith(last)){
        // append-only: preserve existing DOM, don't re-trigger animations
        bubble.insertAdjacentHTML('beforeend',html.slice(last.length));
      }else if(last!==html){
        bubble.innerHTML=html;
      }
      bubble.dataset.lastHtml=html;
    }else{
      const div=document.createElement('div');
      div.className='ai-msg '+m.role;
      div.innerHTML='<div class="ai-bubble">'+html+'</div>';
      div.querySelector('.ai-bubble').dataset.lastHtml=html;
      el.appendChild(div);
    }
  }
  while(el.children.length>aiMsgs.length)el.removeChild(el.lastChild);
  if(pendingAiChatScroll!==null){
    const top=pendingAiChatScroll;
    pendingAiChatScroll=null;
    _applyAiChatScroll(top);
    if(state.dirResultsMode)saveDirViewState();
  }else{
    aiScrollChat();
    if(state.dirResultsMode)saveDirViewState();
  }
  _bindAiChatScrollOnImages(el);
  _syncHomeAiLayout();
  _initGenerateAiLink();
  _highlightGenerateAiSec();
  _syncChatHead();
  if(document.getElementById('aiReuseReq'))_syncReuseReqPanelState();
}
function onInputKey(e){if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendMsg();}}
function useHint(el){
  const input=document.getElementById('aiInput');
  input.value=el.textContent.trim();
  if(state.page==='detail'||state.page==='detail-results'){
    const hintIdx=el.dataset.hintIdx!=null?+el.dataset.hintIdx:null;
    if(hintIdx===0){
      detailUsedHints.add(0);
      sendMsg();
      _syncAiHints();
      return;
    }
    input.focus();
    return;
  }
  sendMsg();
}
function _navigateToGenerateFromHome(){
  if(state.page!=='home')return false;
  _stashAiMsgs('home');
  _beginFreshGenerateConversation();
  state.mainTab='generate';
  state.page='generate';
  _syncNavTabActive('generate');
  return true;
}
function sendMsg(){
  const input=document.getElementById('aiInput');const text=input.value.trim();if(!text)return;
  input.value='';
  const jumpedFromHome=_navigateToGenerateFromHome();
  if(!jumpedFromHome&&state.page==='generate'&&!aiMsgs.length){
    _beginFreshGenerateConversation();
  }
  const willCreateProject=!state.currentProjectId&&(jumpedFromHome||state.page==='generate');
  aiMsgs.push({role:'user',text});
  if(willCreateProject)createProjectFromFirstMessage(text);
  else saveCurrentProject();
  const runAiReply=()=>_deferAi(()=>{
    if(state.aiCtx==='home'||_isGenerateContext()){
      if(text.includes('圣诞')){
        const idx=aiMsgs.push({role:'ai',html:'<div class="ai-typing"><div class="dots"><span></span><span></span><span></span></div></div>'})-1;
        renderAI();
        reloadManifest().then(()=>{
          const bodyText=_christmasAiReplyHtml();
          const tailHtml=_buildChristmasImgsModule()+_buildChristmasFollowupsHtml();
          _deferAi(()=>{
            aiMsgs[idx]={role:'ai',html:bodyText};
            renderAI();
            typeNewTextIn(getAiBubble(idx),()=>{
              const bubble=getAiBubble(idx);
              if(bubble){
                bubble.insertAdjacentHTML('beforeend',tailHtml);
                aiMsgs[idx].html=bubble.innerHTML;
                bubble.dataset.lastHtml=aiMsgs[idx].html;
                aiScrollChat(true);
              }
              if(_isGenerateContext()&&state.generateLeftView==='hero'){
                setGenerateLeftPanel('christmas');
              }
            });
          },700);
        });
        return;
      }
      if(text.includes('盲盒')||text.includes('签到')||text.includes('淘金币')||text.includes('淘宝')){
        const idx=aiMsgs.push({role:'ai',html:'<div class="ai-typing"><div class="dots"><span></span><span></span><span></span></div></div>'})-1;
        renderAI();
        const dir1Srcs=_buildRepoSrcs('home-results-1');
        const img0=homeImages[0]&&homeImages[0].src?homeImages[0].src:'';
        const img1=homeImages[1]&&homeImages[1].src?homeImages[1].src:'';
        const img2=homeImages[2]&&homeImages[2].src?homeImages[2].src:'';
        const img3=homeImages[3]&&homeImages[3].src?homeImages[3].src:'';
        const img4=homeImages[4]&&homeImages[4].src?homeImages[4].src:'';
        const img5=homeImages[5]&&homeImages[5].src?homeImages[5].src:'';
        const img6=homeImages[6]&&homeImages[6].src?homeImages[6].src:'';
        const img7=homeImages[7]&&homeImages[7].src?homeImages[7].src:'';
        const img8=homeImages[8]&&homeImages[8].src?homeImages[8].src:'';
        const ICON1=`<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M7 1.2C4.4 1.2 2.3 3.3 2.3 5.9c0 3.5 4.7 6.9 4.7 6.9s4.7-3.4 4.7-6.9C11.7 3.3 9.6 1.2 7 1.2zm0 6.4c-.9 0-1.6-.7-1.6-1.6S6.1 4.4 7 4.4s1.6.7 1.6 1.6S7.9 7.6 7 7.6z" fill="#FF6200"/></svg>`;
        const ICON2=`<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M7 1L8.5 4.5L12.5 5L9.5 7.8L10.4 12L7 10L3.6 12L4.5 7.8L1.5 5L5.5 4.5L7 1Z" fill="#FF6200"/></svg>`;
        const ICON3=`<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><rect x="2" y="2" width="10" height="10" rx="2" stroke="#FF6200" stroke-width="1.4" fill="none"/><circle cx="7" cy="7" r="2" fill="#FF6200"/></svg>`;
        const thumbsHtml=(onClick,...srcs)=>_buildAiImgsModule(onClick,...srcs);
        const sections=[
          {html:`<div class="ai-sec ai-sec--link" data-left-view="analysis"><div class="ai-sec-title">${ICON1}淘宝金币需求分析</div><div class="ai-sec-desc">基于"提升签到率"的核心目标，需要在视觉吸引力与玩法新鲜感之间找到平衡。建议以盲盒等不确定性玩法为切入点，强化每日签到的期待感与游戏化体验。</div></div>`},
          {html:`<div class="ai-sec ai-sec--link" data-left-view="strategy"><div class="ai-sec-title">${ICON2}核心设计策略</div><ul class="ai-sec-list"><li>利用盲盒不确定性激发用户参与感</li><li>结合签到行为养成每日访问习惯</li><li>视觉强反馈强化"开盒"惊喜瞬间</li><li>叠加连续签到奖励机制提升留存</li></ul></div>`},
          {html:`<div class="ai-sec ai-sec--link" id="dirSec0" data-left-view="dir" data-dir-tab="0"><div class="ai-sec-title">${ICON3}设计方向1：盲盒签到</div><div class="ai-sec-desc">每日签到即可开启一次盲盒，奖励内容随机产出。视觉上以悬浮盲盒+粒子光效为核心，强化"开启瞬间"的仪式感。</div></div>`,tail:thumbsHtml('goDirResults(0)',...dir1Srcs.slice(0,3)),target:'dirSec0'},
          {html:`<div class="ai-sec ai-sec--link" id="dirSec1" data-left-view="dir" data-dir-tab="1"><div class="ai-sec-title">${ICON3}设计方向2：连签打卡挑战</div><div class="ai-sec-desc">以连续签到天数为主线，串联阶梯奖励与里程碑解锁。用进度条+里程碑勋章呈现成长感，增强用户的目标感与坚持动力。</div></div>`,tail:thumbsHtml('goDirResults(1)',img3,img4,img5),target:'dirSec1'},
          {html:`<div class="ai-sec ai-sec--link" id="dirSec2" data-left-view="dir" data-dir-tab="2"><div class="ai-sec-title">${ICON3}设计方向3：签到集徽章成就</div><div class="ai-sec-desc">通过签到收集系列徽章解锁成就，将每日签到转化为收藏养成式体验。徽章图谱+稀有度等级+成就解锁动效，激发用户的收集欲与荣誉感，沉淀长期粘性。</div></div>`,tail:thumbsHtml('goDirResults(2)',img6,img7,img8),target:'dirSec2'}
        ];
        let si=0;let acc='';
        const getBubble=()=>getAiBubble(idx);
        const appendSectionDom=(secHtml)=>{
          const bubble=getBubble();
          if(!bubble)return null;
          bubble.querySelector('.ai-typing')?.remove();
          const wrap=document.createElement('div');
          wrap.innerHTML=secHtml;
          const secEl=wrap.firstElementChild;
          if(!secEl)return null;
          bubble.appendChild(secEl);
          return secEl;
        };
        const nextSection=()=>{
          if(si>=sections.length)return;
          const sec=sections[si];
          const secEl=appendSectionDom(sec.html);
          const bubble=getBubble();
          if(!secEl||!bubble){setTimeout(nextSection,200);return;}
          acc+=sec.html;
          aiMsgs[idx]={role:'ai',html:acc};
          if(bubble)bubble.dataset.lastHtml=acc;
          si++;
          typeNewTextIn(secEl,()=>{
            const appendTail=()=>{
              if(sec.tail&&sec.target){
                const target=bubble.querySelector('#'+sec.target);
                if(target&&!target.dataset.tailAppended){
                  target.insertAdjacentHTML('beforeend',sec.tail);
                  target.dataset.tailAppended='1';
                  requestAnimationFrame(()=>aiScrollChat(true));
                  const cut=acc.lastIndexOf('</div>');
                  if(cut>=0)acc=acc.slice(0,cut)+sec.tail+acc.slice(cut);
                  aiMsgs[idx]={role:'ai',html:acc};
                  bubble.dataset.lastHtml=acc;
                }
              }
              if(_isGenerateContext()&&sec.target&&/^dirSec\d+$/.test(sec.target)&&sec.tail&&!state._firstDirAutoShown&&state.generateLeftView==='hero'){
                const dirIdx=parseInt(sec.target.replace('dirSec',''),10)||0;
                state._firstDirAutoShown=true;
                setGenerateLeftPanel('dir',dirIdx);
              }
              if(si<sections.length)setTimeout(nextSection,400);
            };
            if(sec.tail)setTimeout(appendTail,600);
            else appendTail();
          });
        };
        setTimeout(nextSection,700);
        return;
      }else{
        const idx=aiMsgs.push({role:'ai',html:''})-1;
        replyWithTypewriter(idx,'根据你的描述，我建议从以下几个方向探索：<br><br>1. <b>视觉风格</b>：参考极简主义与几何元素的结合<br>2. <b>色彩方案</b>：低饱和度的蓝绿色调营造专业感<br>3. <b>排版布局</b>：采用不对称网格增加视觉张力<br><br>是否需要我推荐更多相关灵感？',800);
        return;
      }
    }else if(state.aiCtx==='solution'){
      const idx=aiMsgs.push({role:'ai',html:''})-1;
      replyWithTypewriter(idx,'方案已在左侧画布生成。你可以继续描述想调整的方向，例如弹层文案、宝箱动效或奖励反馈样式。',800);
      return;
    }else if(state.aiCtx==='detail'){
      if(text.includes('视觉美感')||(text.includes('同样的风格')&&text.includes('图'))){
        const idx=aiMsgs.push({role:'ai',html:'<div class="ai-typing"><div class="dots"><span></span><span></span><span></span></div></div>'})-1;
        renderAI();
        aiScrollChat(true);
        const srcs=_buildRepoSrcs('detail-similar').slice(0,3);
        const bodyText='好嘞！小菜一碟！<br>这张图片将复古的游戏视觉与现代的版式设计结合得非常巧妙。我将在这个图的基础上为你找到：<br>将极简街景插画与高级海报排版结合的视觉参考。要求画质极高，采用干净、低噪点的高精度像素或扁平矢量风格。画面需具备强烈的国际化设计感，使用大字号的无衬线外文排版，大量留白，展现宁静治愈的日系氛围。';
        const tailHtml=_buildAiImgsModule('goDetailResults()',...srcs);
        _deferAi(()=>replyWithTypewriter(idx,bodyText,500,tailHtml),400);
      }else if(text.includes('盲盒')||text.includes('情绪')){
        const idx=aiMsgs.push({role:'ai',html:''})-1;
        replyWithTypewriter(idx,`同样的情绪，出3个盲盒类早起唤醒的创意：<br><br><b>方案1: 晨雾森林</b> - 清晨薄雾中缓缓打开盲盒，透出温暖晨光<br><b>方案2: 云海日出</b> - 在云海之上开启盲盒，伴随日出金光<br><b>方案3: 山间晨雾</b> - 山谷晨雾缭绕，盲盒从雾中浮现<br><br>推荐相似方案：<div class="ai-card-grid"><div class="ai-card"><img src="https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=300&h=200&fit=crop"><div class="t">山间晨雾</div></div><div class="ai-card"><img src="https://images.unsplash.com/photo-1490750967868-88aa4f44bd0c?w=300&h=200&fit=crop"><div class="t">云海日出</div></div><div class="ai-card"><img src="https://images.unsplash.com/photo-1558618048-3c82c9e0cf47?w=300&h=200&fit=crop"><div class="t">晨雾森林</div></div></div><button class="ai-btn-full" onclick="goDetailResults()">查看全部相似方案</button>`,900);
      }else{
        const idx=aiMsgs.push({role:'ai',html:''})-1;
        replyWithTypewriter(idx,'我正在分析这张海报的设计亮点...<br><br><b>为什么值得看：</b>色彩运用极具辨识度，低饱和蓝调营造出日系文艺气质，人物场景自然生动。<br><br><b>可借鉴方法：</b>将产品融入生活场景，用环境氛围烘托品牌调性。',900);
      }
      return;
    }else{
      const idx=aiMsgs.push({role:'ai',html:''})-1;
      replyWithTypewriter(idx,'收到！我正在为你分析相关设计方向，请稍候...',700);
      return;
    }
    renderAI();
  },600);
  if(jumpedFromHome){
    saveDirViewState();
    render().then(()=>{
      renderAI();
      runAiReply();
    });
    return;
  }
  renderAI();
  runAiReply();
}
function switchTab(t){
  state.mainTab=t;
  closeChatHistory();
  _syncNavTabActive(t);
  if(t==='inspire'){
    const prev=state.page;
    if(prev!=='home')_switchAiMsgs(prev,'home');
    aiMsgs=[];
    homeAiMsgs=[];
    aiChatForceRebuild=true;
    state.page='home';
    state.homeGridRepo=null;
    state.dirResultsMode=false;
    state.generateLeftView='hero';
    state.leftViewStack=[];
    state.dirTab=0;
    saveDirViewState();
  }
  if(t==='generate'){
    const prev=state.page;
    _resetGenerateDiscoverTab(prev);
    saveDirViewState();
    render().then(()=>renderAI());
    return;
  }
  if(t==='project'){
    saveCurrentProject();
    state.page='project';
    render().then(()=>renderAI());
    return;
  }
  if(t==='collection'){
    saveCurrentProject();
    state.page='collection';
    render().then(()=>renderAI());
    return;
  }
  render().then(()=>renderAI());
}
function setCat(el){document.querySelectorAll('.cat-bar .cat-pill').forEach(p=>p.classList.remove('active'));el.classList.add('active');}
function goHome(){
  const prev=state.page;
  if(prev!=='home')_switchAiMsgs(prev,'home');
  aiMsgs=[];
  homeAiMsgs=[];
  aiChatForceRebuild=true;
  state.page='home';
  state.homeGridRepo=null;
  state.dirResultsMode=false;
  state.dirTab=0;
  saveDirViewState();
  render().then(()=>renderAI());
}
async function switchDirTab(i){
  state.dirTab=i;
  state.homeGridRepo=DIR_TABS[i].repo;
  if(_isGenerateContext()&&state.generateLeftView==='dir'){
    saveDirViewState();
    await reloadManifest();
    const el=document.getElementById('contentArea');
    if(el){
      renderDirResults(el);
      _initImgGrids(el);
      bindStickyFilter(el);
      el.scrollTop=0;
    }
    _highlightGenerateAiSec();
    const sec=document.getElementById('dirSec'+i);
    if(sec)sec.scrollIntoView({behavior:'smooth',block:'nearest'});
    return;
  }
  saveDirViewState();
  await reloadManifest();
  await render();
}
async function goDirResults(tab=0){
  if(_isGenerateContext()){
    await setGenerateLeftPanel('dir',tab);
    return;
  }
  state.dirResultsMode=true;
  state.dirTab=tab;
  state.homeGridRepo=DIR_TABS[tab]?.repo??null;
  state.page='home';
  state.aiCtx='home';
  saveDirViewState();
  await reloadManifest();
  await render();
}
function goDir1Results(){goDirResults(0);}
function goResults(){state.page='results';render();}
function goDetail(id){
  const prev=state.page;
  const entering=prev!=='detail';
  if(id!=null){
    state.selectedImg=id;
    state.selectedImgSrc=_repoSrc(DETAIL_HERO_SRC);
  }
  if(entering)_switchAiMsgs(prev,'detail');
  state.page='detail';
  saveDirViewState();
  render().then(()=>{
    renderAI();
    if(entering&&id!=null&&!aiMsgs.some(m=>m.role==='ai'&&String(m.html||m.text||'').includes('小灵忍不住'))){
      startDetailDialog();
    }
  });
}
function goBackFromSolution(){
  const ret=state.solutionReturnPage;
  state.solutionReturnPage=null;
  if(ret==='generate'){
    state.page='generate';
    state.mainTab='generate';
    _syncNavTabActive('generate');
    if(state.currentProjectId){
      const p=projects.find(x=>x.id===state.currentProjectId);
      if(p){
        if(p.generateLeftView&&p.generateLeftView!=='hero'){
          state.generateLeftView=p.generateLeftView;
          state.dirTab=p.dirTab||0;
          state.dirResultsMode=!!p.dirResultsMode;
          state.homeGridRepo=p.homeGridRepo??null;
          state.leftViewStack=Array.isArray(p.leftViewStack)?p.leftViewStack.slice():[];
        }
      }
    }
  }else{
    state.page='home';
  }
  saveDirViewState();
  saveCurrentProject();
  render().then(()=>renderAI());
}
function goReuseFromDetailResults(id){
  const img=detailSimilar.find(i=>i.id===id);
  state.selectedImg=id;
  state.selectedImgSrc=img?img.src:null;
  state.solutionMode='style-transfer';
  state.solutionReturnPage='detail-results';
  state.page='solution';
  saveDirViewState();
  render().then(()=>startStyleTransferGenDialog(state.selectedImgSrc));
}
function goReuseFromHome(id){
  _beginReuseFlow(id,{returnPage:null,forceRequirement:true});
}
function goDetailResults(){
  state.page='detail-results';
  saveDirViewState();
  render().then(()=>{
    renderAI();
    aiScrollChat();
  });
}
function goReuseFromDetail(id){state.selectedImg=id;state.page='editor-detail';render();}
function _aiInputToolbarIcon(name,label){
  if(typeof v3Icon!=='function')return '';
  return `<button type="button" class="ai-input-icon-btn" aria-label="${label}">${v3Icon(name,'#11192D')}</button>`;
}
function _initAiInputToolbar(){
  const tools=document.querySelector('.ai-input-tools');
  if(tools){
    tools.innerHTML=
      _aiInputToolbarIcon('add','添加')+
      _aiInputToolbarIcon('package','附件素材')+
      _aiInputToolbarIcon('adjustment','调节');
  }
  const actions=document.querySelector('.ai-input-actions');
  const sendBtn=document.getElementById('aiSendBtn');
  if(actions&&typeof v3Icon==='function'){
    actions.innerHTML=
      `<button type="button" class="ai-input-icon-btn" aria-label="语音输入">${v3Icon('mic','#11192D')}</button>`+
      (sendBtn?sendBtn.outerHTML:'');
  }
}
function _initShellCopy(){
  const input=document.getElementById('aiInput');
  if(input)input.placeholder=INSPIRE_V3.copy.aiPlaceholder;
  const hints=document.getElementById('aiQuickHints');
  if(hints)hints.innerHTML=_defaultAiHintsHtml();
  _initAiInputToolbar();
  _bindGeneratePlaceholderCycle();
}
restoreDirViewState();
_loadProjectsStore();
_initGenerateAiLink();
_initDetailOverlayDismiss();
_initDetailMediaLayout();
(async()=>{
  _initShellCopy();
  await reloadManifest();
  _patchAllMsgsAssetUrls();
  if(aiMsgs.length)aiChatForceRebuild=true;
  await render();
  renderAI();
})();
document.getElementById('aiChat')?.addEventListener('scroll',()=>{
  if(state.dirResultsMode||state.page==='solution'||aiMsgs.length>0)saveDirViewState();
},{passive:true});
document.getElementById('contentArea')?.addEventListener('scroll',()=>{
  if(state.dirResultsMode||aiMsgs.length>0)saveDirViewState();
},{passive:true});
window.addEventListener('beforeunload',()=>{
  if(state.dirResultsMode||state.page==='solution'||aiMsgs.length>0)saveDirViewState();
});
