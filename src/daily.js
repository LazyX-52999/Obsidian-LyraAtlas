// Configuration is read at the time of the click. Neither template nor
// plugin settings are copied to Lyra storage. Paths must remain in the vault.
function lyraRelative(raw) {
  const path=String(raw||'').trim().replace(/\\/g,'/').replace(/\/+$/,'');
  if(!path)return '';
  if(/^\/|[:\x00-\x1f]|(?:^|\/)\.(?:\.?(?:$|\/)|[^/])/.test(path))return null;
  return normalizePath(path);
}
function lyraDaily(app) {
  const daily=app.plugins?.getPlugin?.('periodic-notes')?.settings?.daily;
  const core=app.internalPlugins?.plugins?.['daily-notes'];
  const legacy='Calendar/Journal/Daily';
  const configured=daily?.enabled?daily:core?.enabled?core.instance?.options:null;
  const fallback=app.vault.getAbstractFileByPath(legacy)?.children?legacy:'';
  const path=lyraRelative(configured?.folder??fallback);
  const template=lyraRelative(configured?.template);
  const format=String(configured?.format||'YYYY-MM-DD').trim();
  return {folder:path?path+'/':'',template,format,valid:path!==null&&template!==null};
}
function lyraFindDay(vault,folder,day) {
  const direct=vault.getAbstractFileByPath(folder+day+'.md');
  if(direct)return direct;
  const path=lyraCatalog(vault).dates(folder).get(day);
  return path?vault.getAbstractFileByPath(path):null;
}
async function lyraDailyText(app,config,day) {
  if(!config.template)return '';
  const name=/\.md$/i.test(config.template)?config.template:config.template+'.md';
  const file=app.vault.getAbstractFileByPath(name);
  if(file?.extension!=='md')throw Error('找不到日记模板，请核对模板路径。');
  const text=await app.vault.cachedRead(file);
  // Templater processes its own syntax on the create event, exactly once.
  // Lyra never interprets scripts or modifies a note after creating it.
  if(text.includes('<%')&&!app.plugins?.getPlugin?.('templater-obsidian')?.settings?.trigger_on_file_creation)
    throw Error('请先启用 Templater 的新建文件触发选项，再使用此日记模板。');
  const selected=moment(day,'YYYY-MM-DD',true);
  return text.replace(/\{\{\s*(title|time|date|yesterday|tomorrow)\s*(?::([^}]+))?\}\}/gi,(_,token,format)=>{
    const key=token.toLowerCase();
    if(key==='title')return config.key||day;
    if(key==='time')return moment().format(format?.trim()||'HH:mm');
    const offset=key==='yesterday'?-1:key==='tomorrow'?1:0;
    return selected.clone().add(offset,'days').format(format?.trim()||'YYYY-MM-DD');
  });
}
async function lyraOpenDay(plugin,day,openFile,week=null,alive=()=>!!plugin.desk&&!plugin.dead) {
  if(plugin.dead||!/^\d{4}-\d\d-\d\d$/.test(day)||!moment(day,'YYYY-MM-DD',true).isValid())return;
  const app=plugin.app,vault=app.vault,config=week||lyraDaily(app);
  if(!week&&!config.valid){new Notice('日记或模板路径无效，请检查日记设置。');return}
  const {folder}=config;
  const key=week?.key||day, target=folder+key+'.md';
  const pending=plugin.pendingDays??=new Map();
  if(pending.has(target))return pending.get(target);
  const visit=async()=>{
    let file=lyraFindDay(vault,folder,key);
    if(!file){
      if(!week&&config.format!=='YYYY-MM-DD')throw Error('Lyra 暂时只支持 YYYY-MM-DD 日记格式，未创建文件。');
      if(folder&&!vault.getAbstractFileByPath(folder.slice(0,-1))?.children)
        throw Error(week?'找不到周记文件夹，请核对周记设置。':'找不到日记文件夹，请核对日记设置。');
      if((week||plugin.options?.confirmDay)&&!await lyraConfirmNote(plugin,target,!!week))return;
      if(!alive())return;
      const text=await lyraDailyText(app,config,day);
      if(!alive())return;
      file=lyraFindDay(vault,folder,key);
      if(!file){
        try{file=await vault.create(target,text)}
        catch(error){
          file=lyraFindDay(vault,folder,key);
          if(!file)throw Error('日记创建失败，请检查目录和写入权限。',{cause:error});
        }
      }
    }
    if(file.extension!=='md')throw Error('日记路径已被其他文件占用。');
    if(alive())await openFile(file);
  };
  const job=Promise.resolve().then(visit).catch(error=>{
    if(!plugin.dead)new Notice(error.message||'日记打开失败。')
  }).finally(()=>pending.delete(target));
  pending.set(target,job);
  return job;
}
