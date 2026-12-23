'use strict';
const $=id=>document.getElementById(id);
const audio=$('audio');
let db,tracks=[],lists=[],current=null,activeURL=null,queue=[],selected=null;
let filtering='all';
const fmt=n=>n>=1048576?(n/1048576).toFixed(1)+' МБ':Math.ceil(n/1024)+' КБ';
const title=f=>f.name.replace(/\.[^.]+$/,'');
const id=()=>crypto.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2);
function message(s){$('status').textContent=s;}
function openDB(){return new Promise((resolve,reject)=>{
  const r=indexedDB.open('my-music-drive',1);
  r.onupgradeneeded=()=>{r.result.createObjectStore('tracks',{keyPath:'id'});r.result.createObjectStore('lists',{keyPath:'id'});};
  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
});}
function all(store){return new Promise((resolve,reject)=>{const r=db.transaction(store).objectStore(store).getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
function write(store,method,value){return new Promise((resolve,reject)=>{const t=db.transaction(store,'readwrite');t.objectStore(store)[method](value);t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);});}
async function load(){tracks=(await all('tracks')).sort((a,b)=>a.added-b.added);lists=await all('lists');renderLists();render();}
function option(value,text){const o=document.createElement('option');o.value=value;o.textContent=text;return o;}
function renderLists(){
  const p=$('playlist');p.replaceChildren(option('all','Все треки'),option('favorites','Избранное'),...lists.map(l=>option(l.id,l.name)));
  if(![...p.options].some(o=>o.value===filtering))filtering='all';p.value=filtering;
  const target=$('assign-playlist');target.replaceChildren(...lists.map(l=>option(l.id,l.name)));$('assign').disabled=!lists.length;
}
function currentView(){
  let list=tracks;
  if(filtering==='favorites')list=tracks.filter(t=>t.favorite);
  else if(filtering!=='all'){const l=lists.find(l=>l.id===filtering);list=tracks.filter(t=>l?.items.includes(t.id));}
  let q=$('search').value.toLocaleLowerCase().trim();
  return list.filter(t=>t.title.toLocaleLowerCase().includes(q));
}
function render(){
  const list=currentView(), host=$('tracks');
  $('heading').textContent=$('playlist').selectedOptions[0]?.textContent||'Все треки';
  host.replaceChildren();
  if(!list.length){const el=document.createElement('p');el.className='empty';el.textContent=tracks.length?'Треки не найдены':'Медиатека пока пуста. Добавь MP3 или M4A из приложения «Файлы».';host.append(el);}
  for(const t of list){
    const row=$('track-template').content.firstElementChild.cloneNode(true);
    row.classList.toggle('active',current===t.id);
    row.querySelector('strong').textContent=t.title;
    row.querySelector('small').textContent=fmt(t.size);
    row.querySelector('.track-play').onclick=()=>play(t.id,list.map(x=>x.id));
    const fav=row.querySelector('.track-favorite');fav.textContent=t.favorite?'♥':'♡';
    fav.onclick=async()=>{try{await write('tracks','put',{...t,favorite:!t.favorite});await load();}catch(e){message('Не удалось изменить избранное.');}};
    row.querySelector('.track-menu').onclick=()=>openMenu(t.id);
    host.append(row);
  }
  $('previous').disabled=$('next').disabled=!tracks.length;
  $('toggle').disabled=!tracks.length;
}
async function persistence(){
  if(!navigator.storage?.persist)return;
  try{const kept=await navigator.storage.persist();if(!kept)message(tracks.length+' треков. Храни оригиналы в «Файлах».');}catch(e){}
}
$('import-button').onclick=()=>$('import').click();
$('import').onchange=async e=>{
  if(!db)return;
  const files=[...e.target.files];e.target.value='';if(!files.length)return;
  $('import-button').disabled=true;
  let added=0,skipped=0;
  try{
    for(const f of files){
      if(!f.type.startsWith('audio/')&&!/\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i.test(f.name)){skipped++;continue;}
      if(tracks.some(t=>t.name===f.name&&t.size===f.size)){skipped++;continue;}
      const item={id:id(),name:f.name,title:title(f),size:f.size,blob:f,added:Date.now(),favorite:false};
      await write('tracks','put',item);tracks.push(item);added++;
      message('Добавлено '+added+' из '+files.length);
    }
    await load();await persistence();message('Добавлено: '+added+(skipped?' · пропущено: '+skipped:'')+' · всего: '+tracks.length);
  }catch(e){message('Сохранено '+added+'. Не удалось добавить остальные файлы: проверь свободное место.');try{await load();}catch(_){}}
  finally{$('import-button').disabled=false;}
};
function stopURL(){audio.pause();audio.removeAttribute('src');audio.load();if(activeURL)URL.revokeObjectURL(activeURL);activeURL=null;}
function setMedia(t){
  if('mediaSession' in navigator){try{navigator.mediaSession.metadata=new MediaMetadata({title:t.title,artist:'Моя музыка'});}catch(e){}}
}
async function play(trackID,ordered){
  const t=tracks.find(t=>t.id===trackID);if(!t)return;
  if(ordered?.length)queue=ordered;
  if(current!==trackID){stopURL();current=trackID;activeURL=URL.createObjectURL(t.blob);audio.src=activeURL;$('now-title').textContent=t.title;$('now-meta').textContent=t.name;setMedia(t);render();}
  try{await audio.play();}catch(e){message('Не удалось воспроизвести. Проверь формат файла или нажми ▶ в плеере.');}
}
function move(step,wrap=true){
  const ids=(queue.length?queue:currentView().map(t=>t.id)).filter(i=>tracks.some(t=>t.id===i));
  if(!ids.length)return;
  const position=ids.indexOf(current);let i=position<0?(step<0?ids.length-1:0):position+step;
  if(!wrap&&(i>=ids.length||i<0))return;
  i=(i+ids.length)%ids.length;play(ids[i],ids);
}
$('previous').onclick=()=>move(-1);$('next').onclick=()=>move(1);$('toggle').onclick=()=>{
  if(!current){move(1);return;}if(audio.paused)play(current);else audio.pause();
};
audio.onplay=()=>{$('toggle').textContent='Ⅱ';};
audio.onpause=()=>{$('toggle').textContent='▶';};
audio.onended=()=>move(1,false);
audio.onerror=()=>{if(current&&audio.getAttribute('src'))message('Этот аудиоформат не воспроизводится в Safari.');};
if('mediaSession' in navigator){for(const [action,handler] of [['play',()=>current&&play(current)],['pause',()=>audio.pause()],['previoustrack',()=>move(-1)],['nexttrack',()=>move(1)]])try{navigator.mediaSession.setActionHandler(action,handler);}catch(e){}}
$('search').oninput=render;
$('playlist').onchange=e=>{filtering=e.target.value;render();};
$('new-playlist').onclick=async()=>{const name=prompt('Название плейлиста:')?.trim();if(!name)return;try{const l={id:id(),name,items:[]};await write('lists','put',l);filtering=l.id;await load();}catch(e){message('Не удалось создать плейлист.');}};
function openMenu(i){selected=tracks.find(t=>t.id===i);if(!selected)return;$('dialog-title').textContent=selected.title;$('assign').disabled=!lists.length;$('track-dialog').showModal();}
$('close-dialog').onclick=()=>$('track-dialog').close();
$('assign').onclick=async()=>{const l=lists.find(l=>l.id===$('assign-playlist').value);if(!l||!selected)return;try{if(!l.items.includes(selected.id))await write('lists','put',{...l,items:[...l.items,selected.id]});await load();$('track-dialog').close();message('Добавлено в «'+l.name+'».');}catch(e){message('Не удалось добавить в плейлист.');}};
$('download').onclick=()=>{if(!selected)return;const u=URL.createObjectURL(selected.blob),a=document.createElement('a');a.href=u;a.download=selected.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000);};
$('delete').onclick=async()=>{if(!selected||!confirm('Удалить копию трека из медиатеки? Оригинал в «Файлах» останется.'))return;try{
 const trackID=selected.id;await write('tracks','delete',trackID);for(const l of lists.filter(l=>l.items.includes(trackID)))await write('lists','put',{...l,items:l.items.filter(i=>i!==trackID)});
 if(current===trackID){stopURL();current=null;$('now-title').textContent='Ничего не играет';$('now-meta').textContent='Выбери трек из медиатеки';}
 await load();$('track-dialog').close();message('Трек удалён из медиатеки.');
}catch(e){message('Не удалось удалить трек.');}};
async function start(){
 try{db=await openDB();await load();$('import-button').disabled=false;$('new-playlist').disabled=false;message(tracks.length+' треков · локальное хранение');}
 catch(e){message('Не получилось открыть локальное хранилище. Открой приложение в Safari.');$('import-button').disabled=true;$('new-playlist').disabled=true;}
 if('serviceWorker' in navigator){try{await navigator.serviceWorker.register('./sw.js');await navigator.serviceWorker.ready;}catch(e){message('Плеер открыт, но офлайн-режим пока не установлен.');}}
}
$('import-button').disabled=true;$('new-playlist').disabled=true;
start();
const linkButton = document.createElement('button');
linkButton.textContent = '＋ Добавить по ссылке';
linkButton.style.width = '100%';
linkButton.style.marginTop = '12px';

document.querySelector('.add').append(linkButton);

linkButton.onclick = async () => {
  const link = prompt('Введите прямую ссылку на аудиофайл');
  if (!link || !db) return;

  try {
    const source = new URL(link);
    if (source.protocol !== 'https:') {
      throw new Error('Требуется HTTPS-ссылка');
    }

    linkButton.disabled = true;
    message('Загрузка музыки…');

    const response = await fetch(source.href);
    if (!response.ok) throw new Error('Файл недоступен');

    const blob = await response.blob();
    const name = decodeURIComponent(
      source.pathname.split('/').pop() || 'track.mp3'
    );

    if (!blob.type.startsWith('audio/') &&
        !(blob.type === 'application/octet-stream' &&
        /\.(mp3|m4a|wav|aac|flac)$/i.test(name))) {
      throw new Error('Ссылка не ведёт на аудиофайл');
    }

    await write('tracks', 'put', {
      id: id(),
      name: name,
      title: name.replace(/\.[^.]+$/, ''),
      size: blob.size,
      blob: blob,
      added: Date.now(),
      favorite: false
    });

    await load();
    message('Музыка сохранена на iPhone');

  } catch (error) {
    message('Ошибка загрузки: ' + error.message);
  } finally {
    linkButton.disabled = false;
  }
};
// ===============================
// ИМПОРТ YOUTUBE MUSIC
// ===============================

const ytPanel = document.createElement('section');

ytPanel.style.marginTop = '20px';

const ytTitle = document.createElement('h2');
ytTitle.textContent = 'YouTube Music';

const ytKey = document.createElement('input');
ytKey.type = 'password';
ytKey.placeholder = 'Введите API-ключ';
ytKey.autocomplete = 'off';
ytKey.style.width = '100%';

const ytLink = document.createElement('input');
ytLink.type = 'url';
ytLink.placeholder = 'Ссылка на плейлист';
ytLink.style.width = '100%';
ytLink.style.marginTop = '10px';

ytLink.value =
  'https://music.youtube.com/playlist?list=PLulN8irurqaaOEqjMpn9Pe-YiiKey3YMx';

const ytButton = document.createElement('button');
ytButton.textContent = 'Импортировать плейлист';
ytButton.style.width = '100%';
ytButton.style.marginTop = '10px';

const ytResults = document.createElement('div');
ytResults.style.marginTop = '15px';

ytPanel.append(
  ytTitle,
  ytKey,
  ytLink,
  ytButton,
  ytResults
);

document.querySelector('.add').append(ytPanel);

ytButton.onclick = async () => {

  const key = ytKey.value.trim();

  if (!key) {
    message('Введите API-ключ');
    return;
  }

  ytButton.disabled = true;
  ytResults.replaceChildren();

  try {

    const playlistID = new URL(ytLink.value)
      .searchParams.get('list');

    if (!playlistID) {
      throw new Error('Неверная ссылка');
    }

    let pageToken = '';
    let songs = [];

    do {

      const endpoint = new URL(
        'https://www.googleapis.com/youtube/v3/playlistItems'
      );

      endpoint.search = new URLSearchParams({
        part: 'snippet',
        maxResults: '50',
        playlistId: playlistID,
        key: key,
        pageToken: pageToken
      });

      message('Получение списка композиций…');

      const response = await fetch(endpoint, {
        credentials: 'omit',
        referrerPolicy: 'strict-origin-when-cross-origin'
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error?.message || 'Ошибка API'
        );
      }

      songs.push(...(data.items || []));

      pageToken = data.nextPageToken || '';

    } while (pageToken);

    for (const song of songs) {

      const item = document.createElement('article');
      item.className = 'track';

      const info = document.createElement('div');
      info.className = 'track-info';

      const name = document.createElement('strong');

      name.textContent = song.snippet.title;

      const artist = document.createElement('small');

      artist.textContent =
        song.snippet.videoOwnerChannelTitle
        || 'YouTube Music';

      info.append(name, artist);

      item.append(info);

      ytResults.append(item);
    }

    message('Получено композиций: ' + songs.length);

  } catch (error) {

    message('Ошибка: ' + error.message);

  } finally {

    ytButton.disabled = false;
  }
};
