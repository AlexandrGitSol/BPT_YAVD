import {readFileSync} from 'node:fs';
import {Script, createContext} from 'node:vm';
import {actions, authorize, navigation, invalidNumber} from './game-actions.mjs';
const original = readFileSync(new URL('./bpt_platform_exchange_v12.html', import.meta.url), 'utf8');
const parts = original.match(/^([\s\S]*)<script>([\s\S]*)<\/script>([\s\S]*)$/);
const engine = parts[2].slice(0, parts[2].lastIndexOf('\nload();'));
const html = parts[1] + '<script src="/game.js" defer></script>' + parts[3];
const client = engine + '\n' + invalidNumber.toString() + '\n' + readFileSync(new URL('./online.js', import.meta.url), 'utf8') +
  '\nconnectGame(' + JSON.stringify(actions) + ');';
new Script(client);
const core = new Script(engine.replace("localStorage.setItem(STORAGE_KEY, JSON.stringify(DB));", "") + '\nconst navigation = ' + JSON.stringify(navigation) + ';\n' + authorize.toString() + `
  ${invalidNumber.toString()}
  const effects = [];
  renderApp = () => effects.push(['render']);
  closeModal = () => effects.push(['close']);
  toast = (...args) => effects.push(['toast', ...args]);
  startCycleWatch = () => {};
  const initial = JSON.stringify(DB);
  function replace(snapshot) {
    for (const key of Object.keys(DB)) delete DB[key];
    Object.assign(DB, JSON.parse(snapshot));
  }
  function seedGame() { replace(initial); seed(); }
  function run(input) {
    const {userId, name, args, fields, view} = input;
    state.user = userId ? DB.users[userId] : null;
    state.activeMap = view?.activeMap === 2 ? 2 : 1;
    state.mapAction = null;
    if (name === '$expire') endCycle(true);
    else if (!authorize(name, args, fields, view)) toast('Доступ запрещён', 'Действие недоступно', 'danger');
    else {
      const invalid = invalidNumber(name,args,fields);
      if (invalid) toast('Проверьте поле',invalid.message,'danger');
      else globalThis[name](...args);
    }
    return JSON.stringify({effects, view:{mapAction:state.mapAction,careerTab:state.careerTab,
      exchangePrefillBuildingId:state.exchangePrefillBuildingId}});
  }
`);

const snapshotScript = new Script('JSON.stringify(DB)');
const runScript = new Script('run(JSON.parse(inputJson))');
const restoreScript = new Script('replace(snapshotJson)');
const seedScript = new Script('seedGame()');
const migrateScript = new Script('migrate()');
const dialog = Symbol('dialog');
function game(snapshot, input = {}) {
  const fields = Object.assign(Object.create(null), input.fields);
  let question;
  const context = createContext({
    localStorage: {setItem(){}},
    document: {getElementById(id) { return fields[id] || {value:'',checked:false}; }},
    confirm(message) { return ask('confirm', message); },
    prompt(message) { return ask('prompt', message); },
    snapshotJson:snapshot, inputJson:JSON.stringify(input),
  }, {codeGeneration:{strings:false,wasm:false}});
  function ask(type, message) {
    if (input.answer?.message === message) return type === 'confirm' ? input.answer.value === true : String(input.answer.value ?? '');
    question = {type,message};
    throw dialog;
  }
  const evaluate = script => script.runInContext(context, {timeout:1500});
  evaluate(core);
  if (snapshot) evaluate(restoreScript);
  return {
    seed:() => evaluate(seedScript),
    migrate:() => evaluate(migrateScript),
    snapshot:() => JSON.parse(evaluate(snapshotScript)),
    run() {
      try { return JSON.parse(evaluate(runScript)); }
      catch (error) { if (question) return {question}; throw error; }
    }
  };
}


const accountHelpers=new Script('({normalizeLoginName,matchingAccounts,createRegisteredPlayer,removePlayerAccounts,reconcileCycleRecords,installTrendProducts})');
const accountsContext=createContext({});
core.runInContext(accountsContext);
export const {normalizeLoginName,matchingAccounts,createRegisteredPlayer,removePlayerAccounts,reconcileCycleRecords,installTrendProducts}=accountHelpers.runInContext(accountsContext);
export {html,client,game};
