let gameRevision = 0;
let renderedRevision = 0;
let working = false;
let updatePending = false;
let polling = false;
let connectionLost = false;

async function gameRequest(path, data) {
  const options = data === undefined ? {} : {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify(data)
  };
  const response = await fetch('/api/' + path, {...options, cache:'no-store', signal:AbortSignal.timeout(12000)});
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), {status:response.status, result});
  return result;
}

function applyGame(remote, resetPage = false) {
  const oldUser = state.user?.id;
  if (!remote.delta) {
    for (const key of Object.keys(DB)) delete DB[key];
  } else if (remote.db.users) {
    remote.db.users = Object.assign(DB.users,remote.db.users);
  }
  Object.assign(DB, remote.db);
  for(const [key,{put,remove}] of Object.entries(remote.patches||{})){
    for(const id of remove)delete DB[key][id];
    for(const [id,value] of Object.entries(put))Object.defineProperty(DB[key],id,{value,writable:true,configurable:true,enumerable:true});
  }
  gameRevision = remote.revision;
  state.user = DB.users[remote.userId];
  state.impersonation = remote.adminId ? {adminId:remote.adminId,targetId:remote.userId} : null;
  if (resetPage || oldUser !== remote.userId || !getNav().some(item => item.id === state.page)) {
    state.page = roleHomePage(state.user.role);
    state.mapAction = null;
    state.showInterviewForm = false;
  }
  updatePending = true;
}

function isCoordinationOpen() {
  return document.querySelector('#modalArea .modal-card > h2')?.textContent === 'Управление партией';
}

function renderOnline() {
  updatePending = false;
  renderApp();
  if (isCoordinationOpen()) openModal('Управление партией',pageCoordination());
}

async function gameTask(task, {login = false} = {}) {
  if (working) return;
  working = true;
  try {
    await task();
  } catch (error) {
    if (error.result?.state) {
      applyGame(error.result.state);
      if(error.status===409 && confirm('Данные изменились. Обновить экран? Несохранённые поля будут очищены.')){
        closeModal();
        renderOnline();
      }
      updateTimerDisplay();
    }
    if (!login && error.status === 401) leaveGame();
    toast('Ошибка', error.status ? error.message : 'Связь с сервером прервалась. Проверьте состояние игры перед повтором.', 'danger');
  } finally {
    working = false;
  }
}

function leaveGame() {
  closeDrawer();
  closeModal();
  clearInterval(state.timer);
  state.timer = null;
  state.user = null;
  state.page = 'dashboard';
  state.impersonation = null;
  gameRevision = 0;
  renderedRevision = 0;
  updatePending = false;
  document.getElementById('snakeLauncher')?.remove();
  renderLogin();
}

function collectFields() {
  const result = Object.create(null);
  for (const element of document.querySelectorAll('input[id],select[id],textarea[id]')) {
    if (element.type !== 'file' && element.type !== 'password') {
      result[element.id] = {value:element.value, checked:!!element.checked};
    }
  }
  return result;
}

async function submitAction(data) {
  try { return await gameRequest('action',data); }
  catch(error) {
    if (error.status) throw error;
    return gameRequest('action',data);
  }
}

function confirmation(name,id,fields,approve) {
  const value = key => fields[key]?.value;
  const label = key => document.getElementById(key)?.selectedOptions?.[0]?.textContent || value(key);
  switch(name) {
    case 'startCycle': return 'Запустить цикл '+(DB.cycles.current+1)+' и начислить выплаты?';
    case 'endCycle': return 'Завершить цикл '+DB.cycles.current+' досрочно и провести расчёты?';
    case 'playerBankTransfer': return 'Перевести '+money(value('playerBankAmount'))+' игроку '+label('playerBankRecipient')+'?';
    case 'doPlayerTransfer': return 'Перевести '+money(value('transferAmount'))+' со счёта '+label('fromAccount')+' на '+label('toAccount')+'?';
    case 'performBankTransfer': return 'Перевести со счёта '+label('bankSource')+' '+money(value('bankTransferAmount'))+' на '+label('bankRecipient')+'?';
    case 'issueFine': return 'Оштрафовать '+label('fineTarget')+' на '+money(value('fineAmount'))+'? Баланс может стать отрицательным.';
    case 'approveLoan': return approve && 'Выдать кредит '+money(DB.loans[id]?.amount)+' клиенту '+DB.loans[id]?.userId+'?';
    case 'closeLoan': return 'Списать '+money(DB.loans[id]?.remaining)+' со счёта '+DB.loans[id]?.userId+' для погашения кредита?';
    case 'manageTender': return approve && 'Назначить тендер корпорации '+label('winner-'+id)+'?';
    case 'reviewTender': return approve && 'Подтвердить реализацию и начислить '+money(DB.tenders[id]?.amount)+' корпорации '+DB.corporations[DB.tenders[id]?.assignedCorpId]?.name+'?';
    case 'handleOffer': {
      const corp = DB.users[DB.offers[id]?.fromId]?.corpId;
      return approve && corp && corp!==state.user.corpId && 'Принять оффер и перейти в корпорацию «'+DB.corporations[corp]?.name+'»?';
    }
    case 'reviewOfferCompletion': return approve && 'Подтвердить работу и выплатить '+money(DB.offers[id]?.salary)+' исполнителю '+DB.offers[id]?.toId+'?';
    case 'submitMediaRequest': {
      const price = DB.settings.mediaPrices?.[value('mediaType')] ?? DEFAULT_MEDIA_PRICES[value('mediaType')];
      return price>0 && 'Отправить заявку в МЕДИА и оплатить '+money(price)+'?';
    }
    case 'fundFromInvestorPool': return 'Выделить '+money(value('fundAmount'))+' из фонда для '+label('fundTarget')+'?';
    case 'payGrant': return 'Выдать '+money(DB.projects[id]?.grant)+' на проект «'+DB.projects[id]?.name+'»?';
    case 'buyBuilding':
    case 'buyProduct': {
      const item = (name==='buyBuilding'?DB.shop.buildings:DB.shop.products)[id];
      return item && (name==='buyBuilding'?'Отправить заявку на покупку «':'Купить «')+item.name+'» за '+money(item.price)+'?';
    }
    case 'buyExchangeListing': return 'Купить здание за '+money(getBuildingListing(id)?.price)+'?';
    case 'rentExchangeListing': return 'Оплатить аренду за весь срок — '+money(getBuildingListing(id)?.price*value('exchangeRentCycles'))+'?';
  }
}

async function sendAction(name,args) {
  return gameTask(async () => {
    const data = {
      name,args,actor:state.user.id,compact:true,operationId:crypto.getRandomValues(new Uint32Array(4)).join("-"),revision:renderedRevision,fields:collectFields(),
      view:{activeMap:state.activeMap,mapAction:state.mapAction}
    };
    const invalid = invalidNumber(name,args,data.fields);
    if (invalid) {
      const field = document.getElementById(invalid.id);
      field?.focus();
      field?.scrollIntoView({block:'center'});
      return toast('Проверьте поле',invalid.message,'danger');
    }
    const message = confirmation(name,args[0],data.fields,args[1]);
    if (message && !confirm(message)) return;
    const file = name==='submitMediaRequest' && document.getElementById('mediaAttachment')?.files?.[0];
    if(file){
      if(!file.size||file.size>2*1024*1024)return toast('Проверьте файл','Выберите непустой файл размером до 2 МБ','warning');
      const reader = new FileReader();
      const encoded = await new Promise((resolve,reject)=>{
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(file);
      });
      data.attachment={name:file.name,data:encoded.slice(encoded.indexOf(',')+1)};
    }
    let remote = await submitAction(data);
    if (remote.question) {
      const {type,message} = remote.question;
      const value = type === 'confirm' ? confirm(message) : prompt(message);
      if (value === null || value === false) return;
      remote = await submitAction({...data,answer:{message,value}});
    }
    applyGame(remote);
    if (name === 'submitOffer' && remote.effects.some(([type]) => type === 'render')) state.careerTab = remote.view.careerTab;
    if (['placeBuildingOnTile','requestBuildingMove'].includes(name) && remote.effects.some(([type]) => type === 'render')) state.mapAction = remote.view.mapAction;
    if (name === 'createExchangeListing') state.exchangePrefillBuildingId = null;
    for (const [type,...args] of remote.effects) {
      if (type === 'render') renderOnline();
      if (type === 'close') closeModal();
      if (type === 'toast') toast(...args);
    }
    updateTimerDisplay();
  });
}

async function pollGame() {
  if (!state.user || working || polling) return;
  const startingRevision = gameRevision;
  const startingId = state.user.id;
  polling = true;
  try {
    const remote = await gameRequest('state?compact=1&actor='+encodeURIComponent(startingId)+'&revision=' + gameRevision);
    if (working || gameRevision !== startingRevision || state.user?.id !== startingId) return;
    if (remote) applyGame(remote);
    if (connectionLost) toast('Соединение восстановлено','Данные партии синхронизированы','success');
    connectionLost = false;
    const editing = document.activeElement?.matches('input,textarea,select') ||
      [...document.querySelectorAll('#root input[id],#root textarea[id],#root select[id]')]
        .some(el => el.dataset.bptEdited === 'true');
    const drawerOpen = document.getElementById('mobileDrawer')?.classList.contains('open');
    if (updatePending && !editing && !drawerOpen && (!document.getElementById('modalArea').firstElementChild || isCoordinationOpen())) {
      const verticalOffset = window.scrollY;
      const mapOffset = document.querySelector('.map-wrapper')?.scrollLeft;
      renderOnline();
      const map = document.querySelector('.map-wrapper');
      window.scrollTo({top:verticalOffset,behavior:'instant'});
      if (map && mapOffset) map.scrollLeft = mapOffset;
    }
    updateTimerDisplay();
  } catch (error) {
    if (working || state.user?.id !== startingId) return;
    if (error.status === 401) leaveGame();
    else if (!connectionLost) {
      connectionLost = true;
      toast('Нет связи с сервером','Игра переподключится автоматически','warning');
    }
  } finally {
    polling = false;
  }
}

async function connectGame(actions) {
  const drawApp=renderApp;
  renderApp=(...args)=>{
    drawApp(...args);
    renderedRevision=gameRevision;
  };
  const dirty = container => document.querySelector(container+' [data-bpt-edited="true"]');
  document.addEventListener('click',event=>{
    const target = event.target.closest('[onclick]');
    if (!target) return;
    if (working && !(target.closest('#modalArea') && document.getElementById('retryLogin'))) {
      event.preventDefault();
      event.stopPropagation();
      return toast('Подождите','Предыдущее действие ещё выполняется','info');
    }
    const handler = target.getAttribute('onclick');
    const dismiss = target.matches('.modal-backdrop') ? target===event.target : handler.startsWith('closeModal()');
    const navigate = /^(go\(|logout\(|state\.\w+Tab=)/.test(handler);
    const scope = target.closest('#modalArea') ? '#modalArea' : '#mainContent';
    if ((dismiss || navigate) && dirty(scope) && !confirm('Уйти без сохранения введённых данных?')) {
      event.preventDefault();
      event.stopPropagation();
    }
  },true);
  window.addEventListener('beforeunload',event=>{
    if (dirty('#modalArea') || dirty('#mainContent')) event.preventDefault();
  });
  matchMedia('(max-width:767px)').addEventListener('change',closeDrawer);
  for (const name of actions) window[name] = (...args) => sendAction(name,args);
  document.addEventListener('input',event => {
    const field = event.target;
    if(field.id==='mediaAttachment'){field.dataset.bptEdited=String(field.files.length>0);return;}
    if (!field.matches('input,textarea,select') || field.matches('[type=file],[type=search],[oninput],[onchange]')) return;
    const original = field.tagName==='SELECT'
      ? ([...field.options].find(o=>o.defaultSelected) || field.options[0])?.value : field.defaultValue;
    field.dataset.bptEdited = String(field.value!==original || field.validity.badInput);
  });
  doLogin = () => gameTask(async () => {
    const name = document.getElementById('loginId').value;
    const password = document.getElementById('loginPwd').value;
    const mode = document.getElementById('loginForm').dataset.mode;
    const corpId = document.getElementById('loginCorp')?.value;
    const credentials = mode==='organizer' ? {mode,id:name,password} : {mode,name,password,corpId};
    let result=await gameRequest('login',credentials);
    if(result.chooseCorporation){
      showRegistrationCorporations(result.corporations);
      return;
    }
    if(result.confirmSeparate){
      if(!await confirmSeparatePlayer())return;
      result=await gameRequest('login',{...credentials,createSeparate:true});
    }
    applyGame(result,true);
    renderOnline();
    startCycleWatch();
  },{login:true});
  logout = () => gameTask(async () => {
    await gameRequest('logout',{});
    leaveGame();
  });
  beginSuperAdminSwitch = () => gameTask(async () => {
    const target = document.getElementById('superSwitchTarget').value;
    applyGame(await gameRequest('switch',{target}),true);
    closeModal();
    renderOnline();
    toast('Режим переключения', 'Вы вошли как ' + state.user.name, 'warning');
  });
  returnToSuperAdmin = () => gameTask(async () => {
    applyGame(await gameRequest('switch',{target:null}),true);
    closeModal();
    renderOnline();
    toast('Возвращение выполнено','Вы снова в аккаунте супер-администратора','success');
  });
  startCycleWatch = () => {
    clearInterval(state.timer);
    state.timer = setInterval(updateTimerDisplay,1000);
  };
  executeFullGameReset = (full=false) => {
    const phrase = document.getElementById('resetDataPhrase')?.value.trim();
    const expected=full?'НАЧАТЬ НОВУЮ ПАРТИЮ':'УДАЛИТЬ ИГРОКОВ';
    if (phrase!==expected) return toast('Подтверждение не совпадает','Введите фразу «'+expected+'» без изменений','danger');
    return gameTask(async () => {
      applyGame(await gameRequest('reset',{phrase,full,revision:gameRevision}),true);
      closeModal();
      renderOnline();
    });
  };
  exportGame = () => {
    if (!requireRole('superadmin')) return;
    const link = document.createElement('a');
    link.href = '/api/export';
    link.click();
  };
  importGame = event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || !confirm('Импорт перезапишет текущие данные. Продолжить?')) return;
    return gameTask(async () => {
      if (file.size > 15 * 1024 * 1024) return toast('Ошибка','Файл слишком большой','danger');
      let db;
      try { db = JSON.parse(await file.text()); }
      catch { return toast('Ошибка','Неверный JSON','danger'); }
      applyGame(await gameRequest('import',{db,revision:gameRevision}),true);
      closeModal();
      renderOnline();
      toast('Готово','Общая база импортирована','success');
    });
  };
  try {
    applyGame(await gameRequest('state'),true);
    renderOnline();
    startCycleWatch();
  } catch (error) {
    leaveGame();
    if (error.status !== 401) toast('Нет связи с сервером','Повторите вход после восстановления соединения','warning');
  }
  let pollTimer;
  function schedulePoll(immediate=false){
    clearTimeout(pollTimer);
    const interval=document.hidden?20000:state.user?.role==='player'?3000:1500;
    pollTimer=setTimeout(()=>{
      pollGame();
      schedulePoll();
    },immediate?0:interval+Math.random()*300);
  }
  document.addEventListener('visibilitychange',()=>schedulePoll(!document.hidden));
  schedulePoll();
}
