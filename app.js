'use strict';

const $ = id => document.getElementById(id);
const audio = $('audio');

let db;
let tracks = [];
let lists = [];
let current = null;
let activeURL = null;
let queue = [];
let selected = null;
let filtering = 'all';
let ytSaving = false;

const id = () => crypto.randomUUID();

const fmt = n => n >= 1048576
  ? (n / 1048576).toFixed(1) + ' МБ'
  : Math.ceil(n / 1024) + ' КБ';

function message(text) {
  $('status').textContent = text;
}

// ========================================
// ЛОКАЛЬНАЯ БАЗА ДАННЫХ INDEXEDDB
// ========================================

function openDB() {

  return new Promise((resolve, reject) => {

    const request = indexedDB.open('my-music-drive', 1);

    request.onupgradeneeded = () => {

      request.result.createObjectStore('tracks', {
        keyPath: 'id'
      });

      request.result.createObjectStore('lists', {
        keyPath: 'id'
      });
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function all(store) {

  return new Promise((resolve, reject) => {

    const request = db.transaction(store)
      .objectStore(store)
      .getAll();

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function write(store, method, value) {

  return new Promise((resolve, reject) => {

    const transaction = db.transaction(
      store,
      'readwrite'
    );

    transaction.objectStore(store)[method](value);

    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function load() {

  tracks = (await all('tracks'))
    .sort((a, b) => a.added - b.added);

  lists = await all('lists');

  renderLists();
  render();
}

async function persistence() {

  try {

    if (navigator.storage?.persist) {
      await navigator.storage.persist();
    }

  } catch {}
}

// ========================================
// СОХРАНЕНИЕ АУДИО
// ========================================

async function saveTrack(blob, name) {

  const existing = tracks.find(t =>
    t.name === name && t.size === blob.size
  );

  if (existing) return existing;

  const item = {
    id: id(),
    name: name,
    title: name.replace(/\.[^.]+$/, ''),
    size: blob.size,
    blob: blob,
    added: Date.now(),
    favorite: false
  };

  await write('tracks', 'put', item);

  tracks.push(item);

  return item;
}

// ========================================
// ПЛЕЙЛИСТЫ
// ========================================

function option(value, text) {

  const o = document.createElement('option');

  o.value = value;
  o.textContent = text;

  return o;
}

function renderLists() {

  const p = $('playlist');

  p.replaceChildren(
    option('all', 'Все треки'),
    option('favorites', 'Избранное'),
    ...lists.map(l => option(l.id, l.name))
  );

  if (![...p.options].some(o => o.value === filtering)) {
    filtering = 'all';
  }

  p.value = filtering;

  $('assign-playlist').replaceChildren(
    ...lists.map(l => option(l.id, l.name))
  );

  $('assign').disabled = !lists.length;
}

function currentView() {

  let list = tracks;

  if (filtering === 'favorites') {

    list = tracks.filter(t => t.favorite);

  } else if (filtering !== 'all') {

    const pl = lists.find(l => l.id === filtering);

    list = tracks.filter(t => pl?.items.includes(t.id));
  }

  const q = $('search').value.toLowerCase().trim();

  return list.filter(t =>
    t.title.toLowerCase().includes(q)
  );
}

function render() {

  const list = currentView();
  const host = $('tracks');

  host.replaceChildren();

  $('heading').textContent =
    $('playlist').selectedOptions[0]?.textContent
    || 'Все треки';

  if (!list.length) {

    const empty = document.createElement('p');

    empty.className = 'empty';

    empty.textContent = tracks.length
      ? 'Треки не найдены'
      : 'Медиатека пока пуста';

    host.append(empty);
  }

  for (const t of list) {

    const row = $('track-template')
      .content.firstElementChild.cloneNode(true);

    row.classList.toggle(
      'active',
      current === t.id
    );

    row.querySelector('strong').textContent = t.title;

    row.querySelector('small').textContent = fmt(t.size);

    row.querySelector('.track-play').onclick =
      () => play(t.id, list.map(x => x.id));

    const fav = row.querySelector('.track-favorite');

    fav.textContent = t.favorite ? '♥' : '♡';

    fav.onclick = async () => {

      try {

        await write('tracks', 'put', {
          ...t,
          favorite: !t.favorite
        });

        await load();

      } catch {
        message('Ошибка сохранения');
      }
    };

    row.querySelector('.track-menu').onclick =
      () => openMenu(t.id);

    host.append(row);
  }

  $('previous').disabled = !tracks.length;
  $('next').disabled = !tracks.length;
  $('toggle').disabled = !tracks.length;
}

// ========================================
// ИМПОРТ ЛОКАЛЬНЫХ ФАЙЛОВ
// ========================================

$('import-button').onclick = () =>
  $('import').click();

$('import').onchange = async e => {

  if (!db) return;

  const files = [...e.target.files];

  e.target.value = '';

  $('import-button').disabled = true;

  let added = 0;

  try {

    for (const file of files) {

      if (!file.type.startsWith('audio/') &&
          !/\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i.test(file.name)) {
        continue;
      }

      const before = tracks.length;

      await saveTrack(file, file.name);

      if (tracks.length > before) added++;

      message('Добавлено: ' + added);
    }

    await load();
    await persistence();

    message('Всего треков: ' + tracks.length);

  } catch {

    message('Ошибка сохранения файлов');

    try {
      await load();
    } catch {}

  } finally {

    $('import-button').disabled = false;
  }
};

// ========================================
// ЗАГРУЗКА ПО ПРЯМОЙ ССЫЛКЕ
// ========================================

async function downloadAudio(link) {

  const url = new URL(link);

  if (url.protocol !== 'https:') {
    throw new Error('Требуется HTTPS');
  }

  const response = await fetch(url.href, {
    credentials: 'omit'
  });

  if (!response.ok) {
    throw new Error('Файл недоступен');
  }

  const blob = await response.blob();

  let name = url.pathname.split('/').pop() || 'track';

  try {
    name = decodeURIComponent(name);
  } catch {}

  const validExtension =
    /\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i.test(name);

  if (!blob.type.startsWith('audio/') &&
      !(blob.type === 'application/octet-stream' &&
        validExtension)) {

    throw new Error('Ссылка не ведёт на аудиофайл');
  }

  if (!blob.size) {
    throw new Error('Пустой файл');
  }

  return { blob, name };
}

const linkButton = document.createElement('button');

linkButton.textContent = '＋ Добавить по ссылке';
linkButton.style.width = '100%';
linkButton.style.marginTop = '12px';
linkButton.disabled = true;

document.querySelector('.add').append(linkButton);

linkButton.onclick = async () => {

  const link = prompt('Введите прямую ссылку на аудио');

  if (!link || !db) return;

  linkButton.disabled = true;

  try {

    message('Загрузка…');

    const file = await downloadAudio(link);

    await saveTrack(file.blob, file.name);

    await load();
    await persistence();

    message('Музыка сохранена на iPhone');

  } catch (error) {

    message('Ошибка: ' + error.message);

  } finally {

    linkButton.disabled = false;
  }
};

// ========================================
// АУДИОПЛЕЕР
// ========================================

function stopURL() {

  audio.pause();
  audio.removeAttribute('src');
  audio.load();

  if (activeURL) {
    URL.revokeObjectURL(activeURL);
  }

  activeURL = null;
}

function setMedia(track) {

  if ('mediaSession' in navigator) {

    try {

      navigator.mediaSession.metadata =
        new MediaMetadata({
          title: track.title,
          artist: 'Моя музыка'
        });

    } catch {}
  }
}

async function play(trackID, ordered) {

  const t = tracks.find(t => t.id === trackID);

  if (!t) return;

  if (ordered?.length) {
    queue = ordered;
  }

  if (current !== trackID) {

    stopURL();

    current = trackID;

    activeURL = URL.createObjectURL(t.blob);

    audio.src = activeURL;

    $('now-title').textContent = t.title;
    $('now-meta').textContent = t.name;

    setMedia(t);
    render();
  }

  try {

    await audio.play();

  } catch {

    message('Ошибка воспроизведения');
  }
}

function move(step, wrap = true) {

  const ids = (
    queue.length
      ? queue
      : currentView().map(t => t.id)
  ).filter(i => tracks.some(t => t.id === i));

  if (!ids.length) return;

  const p = ids.indexOf(current);

  let i = p < 0
    ? (step < 0 ? ids.length - 1 : 0)
    : p + step;

  if (!wrap && (i < 0 || i >= ids.length)) {
    return;
  }

  i = (i + ids.length) % ids.length;

  play(ids[i], ids);
}

$('previous').onclick = () => move(-1);
$('next').onclick = () => move(1);

$('toggle').onclick = () => {

  if (!current) {

    move(1);

  } else if (audio.paused) {

    play(current);

  } else {

    audio.pause();
  }
};

audio.onplay = () => {
  $('toggle').textContent = 'Ⅱ';
};

audio.onpause = () => {
  $('toggle').textContent = '▶';
};

audio.onended = () => move(1, false);

audio.onerror = () => {

  if (current && audio.getAttribute('src')) {
    message('Аудиофайл не поддерживается Safari');
  }
};

// ========================================
// УПРАВЛЕНИЕ С ЭКРАНА БЛОКИРОВКИ
// ========================================

if ('mediaSession' in navigator) {

  const actions = [
    ['play', () => current && play(current)],
    ['pause', () => audio.pause()],
    ['previoustrack', () => move(-1)],
    ['nexttrack', () => move(1)]
  ];

  for (const [action, handler] of actions) {

    try {

      navigator.mediaSession.setActionHandler(
        action,
        handler
      );

    } catch {}
  }
}

// ========================================
// ПОИСК И ПЛЕЙЛИСТЫ
// ========================================

$('search').oninput = render;

$('playlist').onchange = e => {

  filtering = e.target.value;

  render();
};

$('new-playlist').onclick = async () => {

  const name = prompt('Название плейлиста:')?.trim();

  if (!name) return;

  try {

    const list = {
      id: id(),
      name,
      items: []
    };

    await write('lists', 'put', list);

    filtering = list.id;

    await load();

  } catch {

    message('Ошибка создания плейлиста');
  }
};

// ========================================
// МЕНЮ ТРЕКА
// ========================================

function openMenu(i) {

  selected = tracks.find(t => t.id === i);

  if (!selected) return;

  $('dialog-title').textContent = selected.title;
  $('assign').disabled = !lists.length;

  $('track-dialog').showModal();
}

$('close-dialog').onclick = () =>
  $('track-dialog').close();

$('assign').onclick = async () => {

  const list = lists.find(l =>
    l.id === $('assign-playlist').value
  );

  if (!list || !selected) return;

  try {

    if (!list.items.includes(selected.id)) {

      await write('lists', 'put', {
        ...list,
        items: [...list.items, selected.id]
      });
    }

    await load();

    $('track-dialog').close();

    message('Добавлено в плейлист');

  } catch {

    message('Ошибка добавления');
  }
};

// ========================================
// ЭКСПОРТ ФАЙЛА
// ========================================

$('download').onclick = () => {

  if (!selected) return;

  const url = URL.createObjectURL(selected.blob);

  const a = document.createElement('a');

  a.href = url;
  a.download = selected.name;

  document.body.append(a);

  a.click();
  a.remove();

  setTimeout(() => URL.revokeObjectURL(url), 60000);
};

// ========================================
// УДАЛЕНИЕ ТРЕКА
// ========================================

$('delete').onclick = async () => {

  if (!selected) return;

  if (!confirm('Удалить копию трека?')) return;

  try {

    const trackID = selected.id;

    await write('tracks', 'delete', trackID);

    for (const list of lists.filter(l =>
      l.items.includes(trackID)
    )) {

      await write('lists', 'put', {
        ...list,
        items: list.items.filter(i => i !== trackID)
      });
    }

    if (current === trackID) {

      stopURL();

      current = null;

      $('now-title').textContent = 'Ничего не играет';

      $('now-meta').textContent =
        'Выбери трек из медиатеки';
    }

    await load();

    $('track-dialog').close();

    message('Трек удалён');

  } catch {

    message('Ошибка удаления');
  }
};

// ========================================
// ИНТЕРФЕЙС YOUTUBE MUSIC
// ========================================

const ytPanel = document.createElement('section');

ytPanel.style.marginTop = '20px';

const ytTitle = document.createElement('h2');

ytTitle.textContent = 'YouTube Music';

const ytKey = document.createElement('input');

ytKey.type = 'password';
ytKey.placeholder = 'API-ключ YouTube';
ytKey.autocomplete = 'off';
ytKey.style.width = '100%';

const ytLink = document.createElement('input');

ytLink.type = 'url';
ytLink.style.width = '100%';
ytLink.style.marginTop = '10px';

ytLink.value =
  'https://music.youtube.com/playlist?list=PLulN8irurqaaOEqjMpn9Pe-YiiKey3YMx';

const ytButton = document.createElement('button');

ytButton.textContent = 'Импортировать плейлист';
ytButton.style.width = '100%';
ytButton.style.marginTop = '10px';

const bulkButton = document.createElement('button');

bulkButton.textContent = 'Найти и загрузить весь плейлист';
bulkButton.style.width = '100%';
bulkButton.style.marginTop = '10px';

const ytResults = document.createElement('div');

ytPanel.append(
  ytTitle,
  ytKey,
  ytLink,
  ytButton,
  bulkButton,
  ytResults
);

document.querySelector('.add').append(ytPanel);

// ========================================
// ИМПОРТ ПЛЕЙЛИСТА YOUTUBE MUSIC
// ========================================

ytButton.onclick = async () => {

  const key = ytKey.value.trim();

  if (!key) {

    message('Введите API-ключ');

    return;
  }

  ytButton.disabled = true;
  bulkButton.disabled = true;

  ytResults.replaceChildren();

  try {

    const playlistID = new URL(ytLink.value)
      .searchParams.get('list');

    if (!playlistID) {
      throw new Error('Неверная ссылка');
    }

    let pageToken = '';
    let songs = [];

    const seenPages = new Set();

    do {

      const endpoint = new URL(
        'https://www.googleapis.com/youtube/v3/playlistItems'
      );

      endpoint.search = new URLSearchParams({
        part: 'snippet',
        maxResults: '50',
        playlistId: playlistID,
        key
      });

      if (pageToken) {
        endpoint.searchParams.set('pageToken', pageToken);
      }

      message('Получение списка композиций…');

      const response = await fetch(endpoint, {
        credentials: 'omit',
        referrerPolicy: 'strict-origin-when-cross-origin'
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error?.message || 'Ошибка API');
      }

      songs.push(...(data.items || []));

      pageToken = data.nextPageToken || '';

      if (pageToken && seenPages.has(pageToken)) {
        throw new Error('Ошибка пагинации');
      }

      if (pageToken) seenPages.add(pageToken);

    } while (pageToken);

    for (const song of songs) {

      const item = document.createElement('article');

      item.className = 'track';

      item.style.flexWrap = 'wrap';

      const info = document.createElement('div');

      info.className = 'track-info';
      info.style.flexBasis = '100%';

      const name = document.createElement('strong');

      name.textContent = song.snippet.title;

      const artist = document.createElement('small');

      artist.textContent =
        song.snippet.videoOwnerChannelTitle
        || 'YouTube Music';

      info.append(name, artist);

      item.append(info);

      ytAddActions(item, song, playlistID);

      ytResults.append(item);
    }

    message('Получено композиций: ' + songs.length);

  } catch (error) {

    message('Ошибка: ' + error.message);

  } finally {

    ytButton.disabled = false;
    bulkButton.disabled = false;
  }
};

// ========================================
// ЛОКАЛЬНЫЙ ПЛЕЙЛИСТ YOUTUBE MUSIC
// ========================================

async function savePlaylistTrack(
  blob,
  name,
  playlistID
) {

  const track = await saveTrack(blob, name);

  const listID = 'yt-local-' + playlistID;

  const savedLists = await all('lists');

  let list = savedLists.find(l => l.id === listID);

  if (!list) {

    list = {
      id: listID,
      name: 'Плейлист YouTube Music',
      items: []
    };
  }

  if (!list.items.includes(track.id)) {

    list.items.push(track.id);
  }

  await write('lists', 'put', list);

  await load();
  await persistence();
}

// ========================================
// ПОИСК В AUDIUS
// ========================================

function normalizeMusicName(value) {

  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

async function findAudiusTrack(song) {

  const title = song.snippet.title;

  const artist = (
    song.snippet.videoOwnerChannelTitle || ''
  ).replace(/\s*-\s*Topic$/i, '').trim();

  if (!title || !artist) return null;

  const endpoint = new URL(
    'https://api.audius.co/v1/tracks/search'
  );

  endpoint.search = new URLSearchParams({
    query: artist + ' ' + title,
    limit: '20',
    only_downloadable: 'true'
  });

  const response = await fetch(endpoint, {
    credentials: 'omit'
  });

  if (!response.ok) {
    throw new Error('Audius недоступен');
  }

  const data = await response.json();

  const matches = (data.data || []).filter(t => {

    const titleMatches =
      normalizeMusicName(t.title) ===
      normalizeMusicName(title);

    const artistMatches = [
      t.user?.name,
      t.user?.handle,
      t.artist_name
    ].some(name =>
      normalizeMusicName(name) ===
      normalizeMusicName(artist)
    );

    return titleMatches &&
      artistMatches &&
      t.is_downloadable !== false &&
      t.download?.is_downloadable !== false &&
      !t.is_stream_gated &&
      !t.is_download_gated;
  });

  return matches.length === 1
    ? matches[0]
    : null;
}

// ========================================
// КНОПКИ У КАЖДОЙ КОМПОЗИЦИИ
// ========================================

function ytAddActions(item, song, playlistID) {

  const actions = document.createElement('div');

  actions.style.display = 'flex';
  actions.style.flexWrap = 'wrap';
  actions.style.gap = '6px';
  actions.style.width = '100%';

  const fileButton = document.createElement('button');

  fileButton.textContent = 'Файл';

  const urlButton = document.createElement('button');

  urlButton.textContent = 'Ссылка';

  const autoButton = document.createElement('button');

  autoButton.textContent = 'Автопоиск';

  autoButton.dataset.audioAuto = 'true';

  const status = document.createElement('small');

  status.style.width = '100%';

  actions.append(
    fileButton,
    urlButton,
    autoButton
  );

  item.append(actions, status);

  // Импорт существующего файла.

  fileButton.onclick = () => {

    const input = document.createElement('input');

    input.type = 'file';

    input.accept =
      'audio/*,.mp3,.m4a,.flac,.wav';

    input.onchange = async () => {

      const file = input.files[0];

      if (!file || ytSaving) return;

      ytSaving = true;

      try {

        await savePlaylistTrack(
          file,
          file.name,
          playlistID
        );

        status.textContent = '✓ Сохранено';

      } catch (error) {

        status.textContent = error.message;

      } finally {

        ytSaving = false;
      }
    };

    input.click();
  };

  // Загрузка по прямой ссылке.

  urlButton.onclick = async () => {

    if (ytSaving) return;

    const link = prompt('Прямая ссылка на аудиофайл');

    if (!link) return;

    ytSaving = true;
    urlButton.disabled = true;

    try {

      status.textContent = 'Загрузка…';

      const file = await downloadAudio(link);

      await savePlaylistTrack(
        file.blob,
        file.name,
        playlistID
      );

      status.textContent = '✓ Сохранено';

    } catch (error) {

      status.textContent = 'Ошибка: ' + error.message;

    } finally {

      ytSaving = false;
      urlButton.disabled = false;
    }
  };

  // Автоматический поиск и загрузка Audius.

  autoButton.runAuto = async () => {

    if (ytSaving) return 'skipped';

    ytSaving = true;
    autoButton.disabled = true;

    try {

      status.textContent = 'Поиск в Audius…';

      const track = await findAudiusTrack(song);

      if (!track) {

        status.textContent =
          'Точное совпадение не найдено';

        return 'missing';
      }

      status.textContent = 'Загрузка…';

      const response = await fetch(
        'https://api.audius.co/v1/tracks/' +
        encodeURIComponent(track.id) +
        '/download',
        { credentials: 'omit' }
      );

      if (!response.ok) {

        status.textContent =
          'Скачивание недоступно';

        return 'missing';
      }

      const blob = await response.blob();

      const formats = {

        'audio/mpeg': '.mp3',
        'audio/mp3': '.mp3',
        'audio/mp4': '.m4a',
        'audio/x-m4a': '.m4a',
        'audio/aac': '.aac',
        'audio/wav': '.wav',
        'audio/x-wav': '.wav',
        'audio/flac': '.flac'
      };

      const extension = formats[blob.type];

      if (!extension || !blob.size) {

        throw new Error(
          'Неподдерживаемый аудиофайл'
        );
      }

      const name =
        (track.user?.name || 'Audius') + ' - ' +
        track.title + extension;

      await savePlaylistTrack(
        blob,
        name,
        playlistID
      );

      status.textContent = '✓ Сохранено из Audius';

      autoButton.textContent = 'Загружено';

      return 'saved';

    } catch (error) {

      status.textContent = 'Ошибка: ' + error.message;

      return 'error';

    } finally {

      ytSaving = false;

      autoButton.disabled =
        autoButton.textContent === 'Загружено';
    }
  };

  autoButton.onclick = autoButton.runAuto;
}

// ========================================
// АВТОПОИСК ВСЕГО ПЛЕЙЛИСТА
// ========================================

bulkButton.onclick = async () => {

  const buttons = [
    ...ytResults.querySelectorAll(
      'button[data-audio-auto]:not([disabled])'
    )
  ];

  if (!buttons.length) {

    message('Сначала импортируйте плейлист');

    return;
  }

  bulkButton.disabled = true;
  ytButton.disabled = true;

  let saved = 0;
  let missing = 0;
  let errors = 0;

  try {

    for (let i = 0; i < buttons.length; i++) {

      bulkButton.textContent =
        'Обработка ' + (i + 1) +
        ' / ' + buttons.length;

      const result = await buttons[i].runAuto();

      if (result === 'saved') {

        saved++;

      } else if (result === 'missing') {

        missing++;

      } else {

        errors++;
      }

      await new Promise(resolve =>
        setTimeout(resolve, 400)
      );
    }

    message(
      'Загружено: ' + saved +
      ' · Не найдено: ' + missing +
      ' · Ошибки: ' + errors
    );

  } finally {

    bulkButton.disabled = false;
    ytButton.disabled = false;

    bulkButton.textContent =
      'Найти и загрузить весь плейлист';
  }
};

// ========================================
// ЗАПУСК ПРИЛОЖЕНИЯ
// ========================================

async function start() {

  try {

    db = await openDB();

    await load();

    $('import-button').disabled = false;
    $('new-playlist').disabled = false;

    linkButton.disabled = false;

    message(
      tracks.length +
      ' треков · локальное хранение'
    );

  } catch {

    message('Ошибка локального хранилища');
  }

  if ('serviceWorker' in navigator) {

    try {

      await navigator.serviceWorker.register('./sw.js');

      await navigator.serviceWorker.ready;

    } catch {

      message('Ошибка настройки офлайн-режима');
    }
  }
}

$('import-button').disabled = true;
$('new-playlist').disabled = true;

start();
