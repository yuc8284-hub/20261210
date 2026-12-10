// 設定老師的全班共用多人連線伺服器網址（維持不變）
const SERVER_URL = 'https://cfchen58.synology.me:3443';
// 定義本專案在共用伺服器上的房間／頻道識別名稱
const ROOM_ID = 'waterpark-3d-class';

// 宣告全域變數 scene 用來存放 Three.js 的 3D 場景實例
let scene;
// 宣告全域陣列 movers 用來存放所有 NPC 走路路人與騎腳踏車公仔
let movers = [];
// 宣告全域陣列 obstacles 用來存放房屋、樹木、長椅、路燈等靜態障礙物碰撞體 { x, z, radius }
let obstacles = [];
// 宣告全域陣列 walkableRects 用來存放 3 塊方形平台的可行走區域（禁止走水面）
let walkableRects = [];
// 宣告全域陣列 walkableBridges 用來存放連接平台橋樑的可行走線段區間
let walkableBridges = [];
// 宣告全域陣列 boats 用來存放河上航行的船隻物件
let boats = [];
// 宣告全域陣列 boatHitMeshes 用來供射線點擊偵測船隻
let boatHitMeshes = [];
// 宣告全域陣列 greetings 用來存放角色頭頂的純文字問候與聊天資料
let greetings = [];

// 宣告遠端玩家物件字典（以玩家 id 為鍵，存放 mesh、目標座標、外型設定與頭頂標籤）
let remotePlayers = {};
// 記錄上一次向伺服器發送座標的時間戳記，避免過度頻繁發送封包
let lastMoveSyncTime = 0;

// 宣告燈光、水面與燈泡材質參考以便切換白天與夜晚
let ambientLightRef = null;
let dirLightRef = null;
let waterMatRef = null;
let lampBulbMats = [];
let isNightMode = false;

// 宣告目前被點擊等待確認是否搭乘的船隻物件
let pendingBoat = null;

// 宣告本地玩家物件狀態變數（預設一進入畫面即可直接移動與互動）
let player = {
  mesh: null,
  nickname: '快樂旅人',
  appearance: {
    shirtColor: 0xff758f,
    hairColor: 0x4a2c2a,
    hatType: 'straw',
    bagType: 'backpack',
    snackType: 'chips'
  },
  targetPos: null,
  speed: 0.065,
  walkPhase: 0,
  isStarted: true,
  ridingBoat: null,
  boatLoopProgress: 0,
  greetCooldown: 0
};

// 定義角色相遇時隨機出現的三句問候語
const GREETING_PHRASES = ['你好', '天氣真好', '下次見'];

// 建立黃黑斜條紋畫布貼圖的函式，供方形平台側面使用
function createHazardTexture() {
  // 建立一個動態的 HTML5 canvas 元素
  const canvas = document.createElement('canvas');
  // 設定貼圖畫布寬度為 128 像素
  canvas.width = 128;
  // 設定貼圖畫布高度為 128 像素
  canvas.height = 128;
  // 取得 2D 繪圖上下文
  const ctx = canvas.getContext('2d');
  // 設定底色為明亮的遊樂園黃色
  ctx.fillStyle = '#ffd166';
  // 填滿整個貼圖畫布底色
  ctx.fillRect(0, 0, 128, 128);
  // 設定斜條紋顏色為深炭黑色
  ctx.fillStyle = '#222222';
  // 開始繪製左上角第一道斜條紋路徑
  ctx.beginPath();
  // 移動起點到左上角 (0, 0)
  ctx.moveTo(0, 0);
  // 畫線到上方中點 (64, 0)
  ctx.lineTo(64, 0);
  // 畫線到左側中點 (0, 64)
  ctx.lineTo(0, 64);
  // 閉合並填滿斜角區域
  ctx.fill();
  // 開始繪製第二道斜條紋路徑
  ctx.beginPath();
  // 移動起點到右上角 (128, 0)
  ctx.moveTo(128, 0);
  // 畫線到右下角 (128, 64)
  ctx.lineTo(128, 64);
  // 畫線到下方中點 (64, 128)
  ctx.lineTo(64, 128);
  // 畫線到左下角 (0, 128)
  ctx.lineTo(0, 128);
  // 閉合並填滿斜條紋區域
  ctx.fill();
  // 將 2D canvas 轉換為 Three.js 紋理貼圖物件
  const texture = new THREE.CanvasTexture(canvas);
  // 設定水平方向重複貼圖模式
  texture.wrapS = THREE.RepeatWrapping;
  // 設定垂直方向重複貼圖模式
  texture.wrapT = THREE.RepeatWrapping;
  // 設定貼圖在水平重複 10 次、垂直重複 1 次
  texture.repeat.set(10, 1);
  // 回傳產生的斜條紋貼圖
  return texture;
}

// 建立膠囊幾何體的輔助函式（相容 Three.js r128）
function createCapsuleGeometry(radius, length, capSegments = 12, radialSegments = 16) {
  // 若原生支援 CapsuleGeometry 則直接回傳
  if (typeof THREE.CapsuleGeometry === 'function') {
    return new THREE.CapsuleGeometry(radius, length, capSegments, radialSegments);
  }
  // 建立圓柱主體幾何體
  const cyl = new THREE.CylinderGeometry(radius, radius, length, radialSegments, 1);
  // 建立上半球幾何體並平移至圓柱頂端
  const topCap = new THREE.SphereGeometry(radius, radialSegments, capSegments, 0, Math.PI * 2, 0, Math.PI / 2);
  topCap.translate(0, length / 2, 0);
  // 建立下半球幾何體並平移至圓柱底端
  const botCap = new THREE.SphereGeometry(radius, radialSegments, capSegments, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  botCap.translate(0, -length / 2, 0);

  // 建立合併後的非索引 BufferGeometry
  const merged = new THREE.BufferGeometry();
  // 收集各部件非索引幾何體
  const parts = [cyl.toNonIndexed(), topCap.toNonIndexed(), botCap.toNonIndexed()];
  // 計算總頂點數
  let vertexCount = 0;
  parts.forEach(p => { vertexCount += p.attributes.position.count; });
  // 配置位置與法線陣列
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  // 寫入所有頂點資料
  let offset = 0;
  parts.forEach(p => {
    const posAttr = p.attributes.position;
    const normAttr = p.attributes.normal;
    for (let i = 0; i < posAttr.count; i++) {
      positions[(offset + i) * 3] = posAttr.getX(i);
      positions[(offset + i) * 3 + 1] = posAttr.getY(i);
      positions[(offset + i) * 3 + 2] = posAttr.getZ(i);
      normals[(offset + i) * 3] = normAttr.getX(i);
      normals[(offset + i) * 3 + 1] = normAttr.getY(i);
      normals[(offset + i) * 3 + 2] = normAttr.getZ(i);
    }
    offset += posAttr.count;
  });
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return merged;
}

// 初始化整個 3D 水上遊樂園場景的主函式
function initScene() {
  // 清空陣列避免重複初始化時殘留
  movers = [];
  obstacles = [];
  walkableRects = [];
  walkableBridges = [];
  boats = [];
  boatHitMeshes = [];
  lampBulbMats = [];
  remotePlayers = {};
  isNightMode = false;

  // 建立 Three.js 場景物件
  scene = new THREE.Scene();
  // 設定明亮清新的淡藍天空背景色
  scene.background = new THREE.Color(0xdff3ff);
  // 加入淡藍色指數霧效
  scene.fog = new THREE.FogExp2(0xdff3ff, 0.0065);

  // 建立環境光提供柔和基礎照明
  ambientLightRef = new THREE.AmbientLight(0xffffff, 0.68);
  scene.add(ambientLightRef);

  // 建立平行光模擬陽光並投射柔和陰影
  dirLightRef = new THREE.DirectionalLight(0xfff8eb, 0.85);
  dirLightRef.position.set(36, 58, 36);
  dirLightRef.castShadow = true;
  dirLightRef.shadow.mapSize.width = 2048;
  dirLightRef.shadow.mapSize.height = 2048;
  dirLightRef.shadow.camera.left = -50;
  dirLightRef.shadow.camera.right = 50;
  dirLightRef.shadow.camera.top = 50;
  dirLightRef.shadow.camera.bottom = -50;
  dirLightRef.shadow.bias = -0.0005;
  scene.add(dirLightRef);

  // 建立淡藍色水面大平面（玩家不可走在水面上）
  const waterGeo = new THREE.PlaneGeometry(360, 360);
  waterMatRef = new THREE.MeshStandardMaterial({
    color: 0x8fd3f4,
    roughness: 0.25,
    metalness: 0.1
  });
  const water = new THREE.Mesh(waterGeo, waterMatRef);
  water.rotation.x = -Math.PI / 2;
  water.position.y = -1.2;
  water.receiveShadow = true;
  scene.add(water);

  // 取得黃黑斜條紋側面貼圖
  const hazardTex = createHazardTexture();

  // 定義浮在水面上的 3 塊方形平台參數
  const platforms = [
    { x: -16, z: -12, w: 18, d: 18 }, // 左後方方形平台
    { x: 14, z: -12, w: 18, d: 18 },  // 右後方方形平台
    { x: 0, z: 16, w: 20, d: 18 }     // 前方中央方形平台
  ];

  // 逐一建立 3 塊方形平台並記錄可行走區域
  platforms.forEach(p => {
    createPlatform(p.x, p.z, p.w, p.d, hazardTex);
  });

  // 建立連接平台之間的黃色欄杆橋樑並記錄可行走線段
  createBridge(-7, -12, 5, -12, 3.6);
  createBridge(-10, -3, -4, 7, 3.6);
  createBridge(10, -3, 4, 7, 3.6);

  // 在平台上建立遊樂園小屋/房屋（方塊屋身＋圓柱門柱＋球形屋頂裝飾），並加入障礙物清單
  createParkHouse(-19, -15, 0xff9f1c, 0xff595e, 0.35);
  createParkHouse(17, -15, 0x4cc9f0, 0x8338ec, 0.35);
  createParkHouse(-6, 19, 0xffbe0b, 0x06d6a0, -0.4);

  // 在 3 塊平台上建立多邊形樹（綠色與紫色樹冠）並加入障礙物清單
  createPolyTree(-22, -18, false);
  createPolyTree(-22, -7, true);
  createPolyTree(-11, -19, false);

  createPolyTree(20, -18, true);
  createPolyTree(20, -7, false);
  createPolyTree(9, -19, false);

  createPolyTree(-2, 22, true);
  createPolyTree(7, 21, false);
  createPolyTree(1, 22, false);

  // 在平台上建立長椅並加入障礙物清單
  createBench(-15, -18, 0);
  createBench(13, -18, 0);
  createBench(-7.5, 15, Math.PI / 2);
  createBench(7.5, 15, -Math.PI / 2);

  // 在平台上建立路燈並加入障礙物清單
  createStreetLamp(-8.5, -15);
  createStreetLamp(6.5, -15);
  createStreetLamp(-6.5, 8.5);
  createStreetLamp(6.5, 8.5);
  createStreetLamp(-22, -19);
  createStreetLamp(21, -19);

  // 在河上建立可點擊搭乘並能繞島嶼一圈的小船
  initBoats();

  // 初始化 NPC 走路路人與騎腳踏車公仔
  initMovers();

  // 預設直接產生玩家角色，讓打開網頁立即看到完整 3D 畫面與角色
  spawnPlayer({
    nickname: '快樂旅人',
    shirtColor: 0xff758f,
    hairColor: 0x4a2c2a,
    hatType: 'straw',
    bagType: 'backpack',
    snackType: 'chips'
  });
}

// ------------------------------------------------------------
// 多人連線整合區塊（使用老師伺服器上的 mp.js API）
// ------------------------------------------------------------

// 初始化多人連線並註冊所有 MP 事件監聽器
function initMultiplayer() {
  // 確認 mp.js 已成功載入全域 MP 物件
  if (typeof MP === 'undefined') {
    console.warn('找不到 MP 物件，請確認網路可連上 https://cfchen58.synology.me:3443/mp.js');
    const badge = document.getElementById('mp-status-badge');
    if (badge) badge.textContent = '離線模式';
    return;
  }

  // 連線至老師的全班共用伺服器
  MP.connect(SERVER_URL, {
    room: ROOM_ID,
    name: player.nickname
  });

  // 更新右上角連線狀態顯示
  const badge = document.getElementById('mp-status-badge');
  if (badge) badge.textContent = '線上人數：1 人';

  // 監聽全班玩家列表與即時座標更新（MP.on('players')）
  MP.on('players', (playersData) => {
    syncRemotePlayers(playersData);
  });

  // 監聽其他玩家傳來的自訂訊息、聊天與動作廣播（MP.onMessage）
  MP.onMessage((msg) => {
    handleIncomingMPMessage(msg);
  });

  // 連線建立後稍作延遲，廣播一次自己的外型設定與初始座標給大家
  setTimeout(() => {
    broadcastPlayerAppearance();
    broadcastPlayerPosition(true);
  }, 600);
}

// 取得本地玩家目前在 MP 系統中的識別 ID（相容不同欄位命名）
function getMyPlayerId() {
  if (typeof MP === 'undefined') return null;
  return MP.id || MP.playerId || (MP.me && MP.me.id) || null;
}

// 根據 MP.on('players') 回傳的玩家清單同步 3D 場景中的遠端玩家
function syncRemotePlayers(playersData) {
  if (!scene || !playersData) return;

  // 將陣列或物件格式的 playersData 統一轉為 [id, info] 陣列
  const entries = Array.isArray(playersData)
    ? playersData.map(p => [p.id || p.socketId || p.uid, p])
    : Object.entries(playersData);

  const myId = getMyPlayerId();
  const activeIds = new Set();
  let totalCount = 0;

  entries.forEach(([id, info]) => {
    if (!id || !info) return;
    totalCount++;

    // 跳過本地玩家自己，避免重複生成分身
    if (myId && String(id) === String(myId)) return;
    if (!myId && info.name === player.nickname && info.isSelf) return;

    activeIds.add(String(id));

    // 解析對方座標（支援頂層 x/y/z 或巢狀 pos.x/pos.y/pos.z）
    const px = typeof info.x === 'number' ? info.x : (info.pos && typeof info.pos.x === 'number' ? info.pos.x : 0);
    const py = typeof info.y === 'number' ? info.y : (info.pos && typeof info.pos.y === 'number' ? info.pos.y : 0);
    const pz = typeof info.z === 'number' ? info.z : (info.pos && typeof info.pos.z === 'number' ? info.pos.z : 12);
    const rotY = typeof info.rotY === 'number' ? info.rotY : (typeof info.ry === 'number' ? info.ry : 0);
    const nickname = info.name || info.nickname || '同學';

    // 若尚未在場景中建立此遠端玩家，則建立新的 3D 角色與頭頂純文字暱稱
    if (!remotePlayers[id]) {
      const appearance = info.appearance || {
        shirtColor: 0x3a86ff,
        hairColor: 0x2b2d42,
        hatType: 'cap',
        bagType: 'backpack',
        snackType: 'none'
      };

      const mesh = createCharacter(appearance);
      mesh.position.set(px, py, pz);
      mesh.rotation.y = rotY;
      scene.add(mesh);

      // 建立遠端玩家頭頂純文字暱稱標籤
      const labelLayer = document.getElementById('remote-labels-layer');
      const labelEl = document.createElement('div');
      labelEl.className = 'remote-name-tag';
      labelEl.textContent = nickname;
      if (labelLayer) labelLayer.appendChild(labelEl);

      remotePlayers[id] = {
        id: String(id),
        nickname,
        appearance,
        mesh,
        labelEl,
        targetPos: new THREE.Vector3(px, py, pz),
        targetRotY: rotY,
        walkPhase: 0,
        greetCooldown: 0
      };
    } else {
      // 更新既有遠端玩家的目標座標與暱稱
      const rp = remotePlayers[id];
      rp.nickname = nickname;
      if (rp.labelEl) rp.labelEl.textContent = nickname;
      rp.targetPos.set(px, py, pz);
      rp.targetRotY = rotY;

      // 若對方帶有最新外型設定且與目前不同，則重建角色模型
      if (info.appearance && JSON.stringify(info.appearance) !== JSON.stringify(rp.appearance)) {
        rebuildRemotePlayerMesh(rp, info.appearance);
      }
    }
  });

  // 移除已經離線的玩家模型與標籤
  Object.keys(remotePlayers).forEach(id => {
    if (!activeIds.has(String(id))) {
      const rp = remotePlayers[id];
      if (rp.mesh) scene.remove(rp.mesh);
      if (rp.labelEl && rp.labelEl.parentNode) {
        rp.labelEl.parentNode.removeChild(rp.labelEl);
      }
      delete remotePlayers[id];
    }
  });

  // 更新右上角線上人數顯示
  const badge = document.getElementById('mp-status-badge');
  if (badge) {
    badge.textContent = `線上人數：${Math.max(1, totalCount)} 人`;
  }
}

// 依照新的外型設定重新建立遠端玩家的 3D 角色模型
function rebuildRemotePlayerMesh(rp, newAppearance) {
  const curPos = rp.mesh ? rp.mesh.position.clone() : rp.targetPos.clone();
  const curRot = rp.mesh ? rp.mesh.rotation.y : rp.targetRotY;
  if (rp.mesh) scene.remove(rp.mesh);

  const newMesh = createCharacter(newAppearance);
  newMesh.position.copy(curPos);
  newMesh.rotation.y = curRot;
  scene.add(newMesh);

  rp.mesh = newMesh;
  rp.appearance = { ...newAppearance };
}

// 處理透過 MP.onMessage 收到的其他玩家自訂事件與聊天訊息
function handleIncomingMPMessage(msg) {
  if (!msg) return;
  const senderId = msg.from || msg.id || msg.senderId;
  const myId = getMyPlayerId();
  if (myId && senderId && String(senderId) === String(myId)) return;

  // 若為聊天訊息（MP.chat 或 type === 'chat'）
  if (msg.type === 'chat' || typeof msg.text === 'string' || typeof msg.message === 'string') {
    const chatText = msg.text || msg.message;
    const rp = senderId ? remotePlayers[senderId] : null;
    if (rp && rp.mesh && chatText) {
      spawnGreetingBubble(
        new THREE.Vector3(rp.mesh.position.x, rp.mesh.position.y + 1.95, rp.mesh.position.z),
        `${rp.nickname}：${chatText}`
      );
    }
    return;
  }

  // 若為角色外型與暱稱更新廣播
  if (msg.type === 'appearance' && senderId && remotePlayers[senderId]) {
    const rp = remotePlayers[senderId];
    if (msg.nickname) {
      rp.nickname = msg.nickname;
      if (rp.labelEl) rp.labelEl.textContent = msg.nickname;
    }
    if (msg.appearance) {
      rebuildRemotePlayerMesh(rp, msg.appearance);
    }
    return;
  }

  // 若為晝夜切換同步廣播
  if (msg.type === 'nightMode' && typeof msg.isNight === 'boolean') {
    toggleNightMode(msg.isNight, false);
  }
}

// 透過 MP.move 同步本地玩家位置給全班伺服器
function broadcastPlayerPosition(force = false) {
  if (typeof MP === 'undefined' || !player.mesh) return;
  const now = performance.now();
  if (!force && now - lastMoveSyncTime < 75) return;
  lastMoveSyncTime = now;

  MP.move({
    x: Number(player.mesh.position.x.toFixed(3)),
    y: Number(player.mesh.position.y.toFixed(3)),
    z: Number(player.mesh.position.z.toFixed(3)),
    rotY: Number(player.mesh.rotation.y.toFixed(3)),
    name: player.nickname,
    appearance: player.appearance
  });
}

// 透過 MP.send 與 MP.progress 同步本地玩家角色外型與進度狀態
function broadcastPlayerAppearance() {
  if (typeof MP === 'undefined') return;
  MP.send({
    type: 'appearance',
    nickname: player.nickname,
    appearance: player.appearance
  });
  MP.progress({
    nickname: player.nickname,
    ridingBoat: Boolean(player.ridingBoat),
    isNightMode
  });
}

// 發送多人聊天訊息（透過 MP.chat 並顯示在自己頭頂上）
function sendMultiplayerChat(text) {
  const cleanText = (text || '').trim();
  if (!cleanText) return;

  if (typeof MP !== 'undefined' && typeof MP.chat === 'function') {
    MP.chat(cleanText);
  } else if (typeof MP !== 'undefined' && typeof MP.send === 'function') {
    MP.send({ type: 'chat', text: cleanText });
  }

  if (player.mesh) {
    spawnGreetingBubble(
      new THREE.Vector3(player.mesh.position.x, player.mesh.position.y + 1.95, player.mesh.position.z),
      `${player.nickname}：${cleanText}`
    );
  }
}

// 每一幀平滑插值更新遠端玩家位置、走路擺臂擺腿動畫與頭頂純文字暱稱
function updateRemotePlayers(cam) {
  Object.values(remotePlayers).forEach(rp => {
    if (!rp.mesh) return;
    if (rp.greetCooldown > 0) rp.greetCooldown--;

    const dx = rp.targetPos.x - rp.mesh.position.x;
    const dy = rp.targetPos.y - rp.mesh.position.y;
    const dz = rp.targetPos.z - rp.mesh.position.z;
    const dist = Math.hypot(dx, dz);

    // 平滑插值移動到伺服器最新座標
    rp.mesh.position.x += dx * 0.22;
    rp.mesh.position.y += dy * 0.22;
    rp.mesh.position.z += dz * 0.22;
    rp.mesh.rotation.y = rp.targetRotY;

    // 移動中播放擺臂擺腿動畫，靜止時歸零
    if (dist > 0.04) {
      rp.walkPhase += 0.17;
      applyWalkingLimbAnimation(rp.mesh, rp.walkPhase, 0.03);
    } else {
      rp.mesh.userData.leftLegPivot.rotation.x = 0;
      rp.mesh.userData.rightLegPivot.rotation.x = 0;
      rp.mesh.userData.leftArmPivot.rotation.x = 0;
      rp.mesh.userData.rightArmPivot.rotation.x = 0;
    }

    // 更新遠端玩家頭頂純文字暱稱螢幕座標
    if (rp.labelEl && cam) {
      const headWorld = new THREE.Vector3(
        rp.mesh.position.x,
        rp.mesh.position.y + 1.72,
        rp.mesh.position.z
      );
      headWorld.project(cam);
      if (headWorld.z < 1) {
        const sx = (headWorld.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-headWorld.y * 0.5 + 0.5) * window.innerHeight;
        rp.labelEl.style.display = 'block';
        rp.labelEl.style.left = `${sx}px`;
        rp.labelEl.style.top = `${sy}px`;
      } else {
        rp.labelEl.style.display = 'none';
      }
    }
  });
}

// ------------------------------------------------------------
// 場景與互動邏輯區塊
// ------------------------------------------------------------

// 切換白天與夜晚模式（可選擇是否同步廣播給其他玩家）
function toggleNightMode(forceState, shouldBroadcast = true) {
  isNightMode = typeof forceState === 'boolean' ? forceState : !isNightMode;

  if (isNightMode) {
    scene.background.setHex(0x0f1c3f);
    scene.fog.color.setHex(0x0f1c3f);
    if (waterMatRef) {
      waterMatRef.color.setHex(0x1b4965);
      waterMatRef.roughness = 0.18;
    }
    if (ambientLightRef) {
      ambientLightRef.color.setHex(0x5c7cfa);
      ambientLightRef.intensity = 0.42;
    }
    if (dirLightRef) {
      dirLightRef.color.setHex(0xa5d8ff);
      dirLightRef.intensity = 0.45;
    }
    lampBulbMats.forEach(mat => {
      mat.emissiveIntensity = 1.6;
    });
  } else {
    scene.background.setHex(0xdff3ff);
    scene.fog.color.setHex(0xdff3ff);
    if (waterMatRef) {
      waterMatRef.color.setHex(0x8fd3f4);
      waterMatRef.roughness = 0.25;
    }
    if (ambientLightRef) {
      ambientLightRef.color.setHex(0xffffff);
      ambientLightRef.intensity = 0.68;
    }
    if (dirLightRef) {
      dirLightRef.color.setHex(0xfff8eb);
      dirLightRef.intensity = 0.85;
    }
    lampBulbMats.forEach(mat => {
      mat.emissiveIntensity = 0.85;
    });
  }

  const btn = document.getElementById('toggle-night-btn');
  if (btn) {
    btn.textContent = isNightMode ? '切換白天' : '切換夜晚';
  }

  // 透過 MP.send 同步晝夜切換狀態
  if (shouldBroadcast && typeof MP !== 'undefined') {
    MP.send({ type: 'nightMode', isNight: isNightMode });
  }
}

// 建立河上的遊樂園小船（方塊船身＋圓柱桅杆與船燈＋球體裝飾）
function createBoat(config = {}) {
  const {
    hullColor = 0xff6b6b,
    cabinColor = 0xfff3b0,
    orbitRadiusX = 31,
    orbitRadiusZ = 29,
    startAngle = 0,
    angularSpeed = 0.0045,
    name = '彩虹遊園船'
  } = config;

  const boatGroup = new THREE.Group();

  const hullGeo = new THREE.BoxGeometry(2.2, 0.75, 4.4);
  const hullMat = new THREE.MeshStandardMaterial({ color: hullColor, roughness: 0.45 });
  const hullMesh = new THREE.Mesh(hullGeo, hullMat);
  hullMesh.position.set(0, -0.75, 0);
  hullMesh.castShadow = true;
  hullMesh.receiveShadow = true;
  boatGroup.add(hullMesh);

  const cabinGeo = new THREE.BoxGeometry(1.5, 0.7, 1.8);
  const cabinMat = new THREE.MeshStandardMaterial({ color: cabinColor, roughness: 0.5 });
  const cabinMesh = new THREE.Mesh(cabinGeo, cabinMat);
  cabinMesh.position.set(0, -0.1, -0.3);
  cabinMesh.castShadow = true;
  boatGroup.add(cabinMesh);

  const bowGeo = new THREE.SphereGeometry(0.45, 14, 14);
  const bowMat = new THREE.MeshStandardMaterial({ color: 0xffbe0b, roughness: 0.4 });
  const bowMesh = new THREE.Mesh(bowGeo, bowMat);
  bowMesh.position.set(0, -0.35, 2.0);
  bowMesh.castShadow = true;
  boatGroup.add(bowMesh);

  const mastGeo = new THREE.CylinderGeometry(0.08, 0.1, 2.1, 10);
  const mastMat = new THREE.MeshStandardMaterial({ color: 0xf8f9fa, roughness: 0.4 });
  const mastMesh = new THREE.Mesh(mastGeo, mastMat);
  mastMesh.position.set(0, 0.8, -0.3);
  mastMesh.castShadow = true;
  boatGroup.add(mastMesh);

  const lanternMat = new THREE.MeshStandardMaterial({
    color: 0xfff3b0,
    emissive: 0xffd166,
    emissiveIntensity: 0.9
  });
  lampBulbMats.push(lanternMat);
  const lanternGeo = new THREE.SphereGeometry(0.28, 14, 14);
  const lanternMesh = new THREE.Mesh(lanternGeo, lanternMat);
  lanternMesh.position.set(0, 1.95, -0.3);
  boatGroup.add(lanternMesh);

  const boatObj = {
    name,
    group: boatGroup,
    seatOffset: new THREE.Vector3(0, 0.25, -0.3),
    orbitRadiusX,
    orbitRadiusZ,
    angle: startAngle,
    angularSpeed
  };

  boatGroup.traverse(child => {
    if (child.isMesh) {
      child.userData.boatRef = boatObj;
      boatHitMeshes.push(child);
    }
  });

  const pos = getBoatOrbitPosition(boatObj, boatObj.angle);
  boatGroup.position.copy(pos);
  boatGroup.rotation.y = getBoatOrbitHeading(boatObj, boatObj.angle);
  scene.add(boatGroup);

  return boatObj;
}

// 計算繞島嶼一圈的橢圓航線座標
function getBoatOrbitPosition(boat, angle) {
  const x = Math.cos(angle) * boat.orbitRadiusX;
  const z = Math.sin(angle) * boat.orbitRadiusZ + 1;
  const bobY = Math.sin(angle * 4) * 0.08;
  return new THREE.Vector3(x, bobY, z);
}

// 計算小船沿航線切線方向的朝向角度
function getBoatOrbitHeading(boat, angle) {
  const dx = -Math.sin(angle) * boat.orbitRadiusX;
  const dz = Math.cos(angle) * boat.orbitRadiusZ;
  return Math.atan2(dx, dz);
}

// 初始化河上的兩艘遊樂園小船
function initBoats() {
  const boat1 = createBoat({
    name: '草莓甜心船',
    hullColor: 0xff6b6b,
    cabinColor: 0xfff3b0,
    orbitRadiusX: 31,
    orbitRadiusZ: 29,
    startAngle: 0.4,
    angularSpeed: 0.0045
  });
  const boat2 = createBoat({
    name: '海豚悠遊船',
    hullColor: 0x3a86ff,
    cabinColor: 0xa8e6cf,
    orbitRadiusX: 31,
    orbitRadiusZ: 29,
    startAngle: Math.PI + 0.4,
    angularSpeed: 0.0045
  });
  boats.push(boat1, boat2);
}

// 更新河上船隻繞島航行與搭乘中玩家的同步位置
function updateBoats() {
  boats.forEach(boat => {
    const prevAngle = boat.angle;
    boat.angle += boat.angularSpeed;
    const deltaAngle = boat.angle - prevAngle;

    const pos = getBoatOrbitPosition(boat, boat.angle);
    boat.group.position.copy(pos);
    boat.group.rotation.y = getBoatOrbitHeading(boat, boat.angle);

    if (player.isStarted && player.mesh && player.ridingBoat === boat) {
      player.boatLoopProgress += Math.abs(deltaAngle);
      player.mesh.position.set(
        boat.group.position.x + boat.seatOffset.x,
        boat.group.position.y + boat.seatOffset.y,
        boat.group.position.z + boat.seatOffset.z
      );
      player.mesh.rotation.y = boat.group.rotation.y;

      // 搭船移動時也同步位置給全班玩家
      broadcastPlayerPosition(false);

      // 繞島完整一圈（2 * PI 弧度）後自動靠岸回到安全平台起點
      if (player.boatLoopProgress >= Math.PI * 2) {
        disembarkPlayerToSafeGround();
      }
    }
  });
}

// 請求搭乘指定船隻（顯示確認對話框）
function promptBoardBoat(boat) {
  if (!player.isStarted || !player.mesh || player.ridingBoat) return;
  pendingBoat = boat;
  const modal = document.getElementById('boat-modal');
  const textEl = document.getElementById('boat-modal-text');
  if (textEl) {
    textEl.textContent = `要搭乘「${boat.name}」繞島嶼一圈嗎？`;
  }
  if (modal) {
    modal.style.display = 'block';
  }
}

// 確認搭船，讓玩家登上船隻繞島嶼一圈
function confirmBoardBoat() {
  if (!pendingBoat || !player.mesh) return;
  player.ridingBoat = pendingBoat;
  player.boatLoopProgress = 0;
  player.targetPos = null;
  pendingBoat = null;

  const modal = document.getElementById('boat-modal');
  if (modal) modal.style.display = 'none';
  const disBtn = document.getElementById('disembark-btn');
  if (disBtn) disBtn.style.display = 'inline-block';

  broadcastPlayerAppearance();
}

// 取消搭船詢問
function cancelBoardBoat() {
  pendingBoat = null;
  const modal = document.getElementById('boat-modal');
  if (modal) modal.style.display = 'none';
}

// 讓玩家離開船隻回到最近的可行走平台地面
function disembarkPlayerToSafeGround() {
  if (!player.mesh) return;
  player.ridingBoat = null;
  player.boatLoopProgress = 0;
  player.targetPos = null;

  const disBtn = document.getElementById('disembark-btn');
  if (disBtn) disBtn.style.display = 'none';

  const curPos = player.mesh.position;
  const safeSpot = findSafeDestination(curPos.x * 0.55, curPos.z * 0.55) || new THREE.Vector3(0, 0, 12);
  player.mesh.position.copy(safeSpot);

  broadcastPlayerPosition(true);
  broadcastPlayerAppearance();
}

// 建立單一方形平台並將其加入可行走矩形區域
function createPlatform(x, z, width, depth, hazardTex) {
  const height = 1.6;
  const geo = new THREE.BoxGeometry(width, height, depth);
  const topMat = new THREE.MeshStandardMaterial({ color: 0xa8e6cf, roughness: 0.7 });
  const bottomMat = new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 0.8 });
  const sideMat = new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.5 });
  const materials = [sideMat, sideMat, topMat, bottomMat, sideMat, sideMat];
  const mesh = new THREE.Mesh(geo, materials);
  mesh.position.set(x, -height / 2, z);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  scene.add(mesh);

  const margin = 0.7;
  walkableRects.push({
    minX: x - width / 2 + margin,
    maxX: x + width / 2 - margin,
    minZ: z - depth / 2 + margin,
    maxZ: z + depth / 2 - margin,
    y: 0
  });
}

// 建立連接兩點之間的黃色欄杆橋樑並記錄可行走通道
function createBridge(x1, z1, x2, z2, width) {
  const bridgeGroup = new THREE.Group();
  const dx = x2 - x1;
  const dz = z2 - z1;
  const length = Math.sqrt(dx * dx + dz * dz);
  const angle = Math.atan2(dx, dz);

  const deckGeo = new THREE.BoxGeometry(width, 0.3, length);
  const deckMat = new THREE.MeshStandardMaterial({ color: 0xf4a261, roughness: 0.6 });
  const deck = new THREE.Mesh(deckGeo, deckMat);
  deck.receiveShadow = true;
  deck.castShadow = true;
  bridgeGroup.add(deck);

  const railMat = new THREE.MeshStandardMaterial({ color: 0xffd166, roughness: 0.4 });
  const sideOffset = width / 2 - 0.15;

  [-sideOffset, sideOffset].forEach(offsetX => {
    const topRailGeo = new THREE.BoxGeometry(0.15, 0.15, length);
    const topRail = new THREE.Mesh(topRailGeo, railMat);
    topRail.position.set(offsetX, 1.1, 0);
    topRail.castShadow = true;
    bridgeGroup.add(topRail);

    const postCount = Math.floor(length / 1.5) + 1;
    for (let i = 0; i < postCount; i++) {
      const posZ = -length / 2 + (i * (length / (postCount - 1 || 1)));
      const postGeo = new THREE.CylinderGeometry(0.08, 0.08, 1.1, 8);
      const post = new THREE.Mesh(postGeo, railMat);
      post.position.set(offsetX, 0.55, posZ);
      post.castShadow = true;
      bridgeGroup.add(post);
    }
  });

  bridgeGroup.position.set((x1 + x2) / 2, 0.05, (z1 + z2) / 2);
  bridgeGroup.rotation.y = angle;
  scene.add(bridgeGroup);

  walkableBridges.push({
    x1,
    z1,
    x2,
    z2,
    halfWidth: width / 2 - 0.55,
    y: 0.05
  });
}

// 用方塊、圓柱與球體拼出遊樂園房屋並加入碰撞體
function createParkHouse(x, z, wallColor, roofColor, rotY) {
  const houseGroup = new THREE.Group();
  const wallMat = new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.55 });
  const roofMat = new THREE.MeshStandardMaterial({ color: roofColor, roughness: 0.45 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });

  const bodyGeo = new THREE.BoxGeometry(2.8, 2.2, 2.6);
  const bodyMesh = new THREE.Mesh(bodyGeo, wallMat);
  bodyMesh.position.set(0, 1.1, 0);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  houseGroup.add(bodyMesh);

  const roofGeo = new THREE.SphereGeometry(2.15, 18, 14, 0, Math.PI * 2, 0, Math.PI / 2);
  const roofMesh = new THREE.Mesh(roofGeo, roofMat);
  roofMesh.position.set(0, 2.2, 0);
  roofMesh.scale.set(1.05, 0.72, 1.0);
  roofMesh.castShadow = true;
  houseGroup.add(roofMesh);

  const spireGeo = new THREE.CylinderGeometry(0.14, 0.18, 0.9, 10);
  const spireMesh = new THREE.Mesh(spireGeo, trimMat);
  spireMesh.position.set(0, 3.65, 0);
  spireMesh.castShadow = true;
  houseGroup.add(spireMesh);

  [-0.75, 0.75].forEach(px => {
    const pillarGeo = new THREE.CylinderGeometry(0.12, 0.12, 1.8, 10);
    const pillar = new THREE.Mesh(pillarGeo, trimMat);
    pillar.position.set(px, 0.9, 1.38);
    pillar.castShadow = true;
    houseGroup.add(pillar);
  });

  houseGroup.position.set(x, 0, z);
  houseGroup.rotation.y = rotY;
  scene.add(houseGroup);

  obstacles.push({ x, z, radius: 2.25, kind: 'house' });
}

// 建立多邊形樹木並加入碰撞體
function createPolyTree(x, z, isPurple) {
  const treeGroup = new THREE.Group();
  const trunkGeo = new THREE.CylinderGeometry(0.24, 0.38, 2.2, 8);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x8d5b4c, flatShading: true });
  const trunk = new THREE.Mesh(trunkGeo, trunkMat);
  trunk.position.y = 1.1;
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  treeGroup.add(trunk);

  const palette = isPurple
    ? [0x9b5de5, 0xb5179e, 0xc77dff]
    : [0x2ec4b6, 0x52b788, 0x80ed99];

  const spheres = [
    { r: 1.35, x: 0, y: 2.6, z: 0, color: palette[0] },
    { r: 1.05, x: 0.45, y: 3.4, z: 0.3, color: palette[1] },
    { r: 0.85, x: -0.35, y: 4.0, z: -0.2, color: palette[2] }
  ];

  spheres.forEach(s => {
    const polyGeo = new THREE.IcosahedronGeometry(s.r, 0);
    const polyMat = new THREE.MeshStandardMaterial({
      color: s.color,
      flatShading: true,
      roughness: 0.6
    });
    const polyMesh = new THREE.Mesh(polyGeo, polyMat);
    polyMesh.position.set(s.x, s.y, s.z);
    polyMesh.rotation.set(Math.random(), Math.random(), Math.random());
    polyMesh.castShadow = true;
    polyMesh.receiveShadow = true;
    treeGroup.add(polyMesh);
  });

  treeGroup.position.set(x, 0, z);
  scene.add(treeGroup);

  obstacles.push({ x, z, radius: 1.15, kind: 'tree' });
}

// 建立長椅並加入碰撞體
function createBench(x, z, rotY) {
  const benchGroup = new THREE.Group();
  const seatMat = new THREE.MeshStandardMaterial({ color: 0xff6b6b, roughness: 0.5 });
  const legMat = new THREE.MeshStandardMaterial({ color: 0x1d3557, roughness: 0.4 });

  const seatGeo = new THREE.BoxGeometry(2.4, 0.16, 0.8);
  const seat = new THREE.Mesh(seatGeo, seatMat);
  seat.position.set(0, 0.5, 0);
  seat.castShadow = true;
  seat.receiveShadow = true;
  benchGroup.add(seat);

  const backGeo = new THREE.BoxGeometry(2.4, 0.72, 0.16);
  const back = new THREE.Mesh(backGeo, seatMat);
  back.position.set(0, 0.92, -0.35);
  back.rotation.x = -0.15;
  back.castShadow = true;
  benchGroup.add(back);

  [[-1.0, -0.25], [1.0, -0.25], [-1.0, 0.25], [1.0, 0.25]].forEach(pos => {
    const legGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.5, 8);
    const leg = new THREE.Mesh(legGeo, legMat);
    leg.position.set(pos[0], 0.25, pos[1]);
    leg.castShadow = true;
    benchGroup.add(leg);
  });

  benchGroup.position.set(x, 0, z);
  benchGroup.rotation.y = rotY;
  scene.add(benchGroup);

  obstacles.push({ x, z, radius: 1.1, kind: 'bench' });
}

// 建立路燈並加入碰撞體
function createStreetLamp(x, z) {
  const lampGroup = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xf8f9fa, roughness: 0.35 });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff3b0,
    emissive: 0xffd166,
    emissiveIntensity: 0.85
  });
  lampBulbMats.push(bulbMat);

  const baseGeo = new THREE.CylinderGeometry(0.24, 0.34, 0.4, 12);
  const base = new THREE.Mesh(baseGeo, poleMat);
  base.position.y = 0.2;
  base.castShadow = true;
  lampGroup.add(base);

  const poleGeo = new THREE.CylinderGeometry(0.08, 0.12, 3.4, 12);
  const pole = new THREE.Mesh(poleGeo, poleMat);
  pole.position.y = 1.9;
  pole.castShadow = true;
  lampGroup.add(pole);

  const bulbGeo = new THREE.SphereGeometry(0.38, 16, 16);
  const bulb = new THREE.Mesh(bulbGeo, bulbMat);
  bulb.position.y = 3.75;
  lampGroup.add(bulb);

  lampGroup.position.set(x, 0, z);
  scene.add(lampGroup);

  obstacles.push({ x, z, radius: 0.55, kind: 'lamp' });
}

// 建立可愛大頭（頭身比約 1 : 1.5）膠囊角色函式
function createCharacter(config = {}) {
  const {
    shirtColor = 0xff758f,
    hairColor = 0x4a2c2a,
    hatType = 'none',
    bagType = 'none',
    snackType = 'none'
  } = config;

  const charGroup = new THREE.Group();
  const headRadius = 0.33;

  const skinMat = new THREE.MeshStandardMaterial({ color: 0xffd6ba, roughness: 0.6 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.55 });
  const hairMat = new THREE.MeshStandardMaterial({ color: hairColor, roughness: 0.7 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x2b2d42, roughness: 0.65 });

  const legGeo = createCapsuleGeometry(0.065, 0.22, 8, 12);

  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.11, 0.36, 0);
  const leftLegMesh = new THREE.Mesh(legGeo, pantsMat);
  leftLegMesh.position.set(0, -0.175, 0);
  leftLegMesh.castShadow = true;
  leftLegPivot.add(leftLegMesh);
  charGroup.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.11, 0.36, 0);
  const rightLegMesh = new THREE.Mesh(legGeo, pantsMat);
  rightLegMesh.position.set(0, -0.175, 0);
  rightLegMesh.castShadow = true;
  rightLegPivot.add(rightLegMesh);
  charGroup.add(rightLegPivot);

  const torsoGeo = createCapsuleGeometry(0.19, 0.26, 10, 16);
  const torsoMesh = new THREE.Mesh(torsoGeo, shirtMat);
  torsoMesh.position.set(0, 0.66, 0);
  torsoMesh.castShadow = true;
  torsoMesh.receiveShadow = true;
  charGroup.add(torsoMesh);

  const armGeo = createCapsuleGeometry(0.055, 0.20, 8, 12);

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.24, 0.88, 0);
  const leftArmMesh = new THREE.Mesh(armGeo, skinMat);
  leftArmMesh.position.set(0, -0.14, 0);
  leftArmMesh.castShadow = true;
  leftArmPivot.add(leftArmMesh);

  if (snackType !== 'none') {
    const snackGroup = new THREE.Group();
    snackGroup.position.set(0, -0.26, 0.06);
    if (snackType === 'chips') {
      const chipsGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.18, 12);
      const chipsMat = new THREE.MeshStandardMaterial({ color: 0xffbe0b, roughness: 0.4 });
      const chipsMesh = new THREE.Mesh(chipsGeo, chipsMat);
      chipsMesh.castShadow = true;
      snackGroup.add(chipsMesh);
    } else if (snackType === 'chocolate') {
      const chocGeo = new THREE.BoxGeometry(0.13, 0.15, 0.05);
      const chocMat = new THREE.MeshStandardMaterial({ color: 0x5c2c16, roughness: 0.35 });
      const chocMesh = new THREE.Mesh(chocGeo, chocMat);
      chocMesh.castShadow = true;
      snackGroup.add(chocMesh);
    } else if (snackType === 'jelly') {
      const jellyGeo = new THREE.SphereGeometry(0.075, 12, 12);
      const jellyMat = new THREE.MeshStandardMaterial({ color: 0xff4d6d, roughness: 0.2 });
      const jellyMesh = new THREE.Mesh(jellyGeo, jellyMat);
      jellyMesh.castShadow = true;
      snackGroup.add(jellyMesh);
    }
    leftArmPivot.add(snackGroup);
  }
  charGroup.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.24, 0.88, 0);
  const rightArmMesh = new THREE.Mesh(armGeo, skinMat);
  rightArmMesh.position.set(0, -0.14, 0);
  rightArmMesh.castShadow = true;
  rightArmPivot.add(rightArmMesh);
  charGroup.add(rightArmPivot);

  if (bagType === 'backpack') {
    const bagGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.34, 12);
    const bagMat = new THREE.MeshStandardMaterial({ color: 0x3a86ff, roughness: 0.5 });
    const bagMesh = new THREE.Mesh(bagGeo, bagMat);
    bagMesh.position.set(0, 0.68, -0.24);
    bagMesh.castShadow = true;
    charGroup.add(bagMesh);
  } else if (bagType === 'crossbody') {
    const sideBagGeo = new THREE.BoxGeometry(0.12, 0.22, 0.22);
    const sideBagMat = new THREE.MeshStandardMaterial({ color: 0xfb5607, roughness: 0.5 });
    const sideBagMesh = new THREE.Mesh(sideBagGeo, sideBagMat);
    sideBagMesh.position.set(0.22, 0.58, 0.02);
    sideBagMesh.castShadow = true;
    charGroup.add(sideBagMesh);
  } else if (bagType === 'tote') {
    const toteGeo = new THREE.BoxGeometry(0.08, 0.22, 0.24);
    const toteMat = new THREE.MeshStandardMaterial({ color: 0x06d6a0, roughness: 0.55 });
    const toteMesh = new THREE.Mesh(toteGeo, toteMat);
    toteMesh.position.set(0.28, 0.44, 0.04);
    toteMesh.castShadow = true;
    charGroup.add(toteMesh);
  }

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.24, 0);

  const headGeo = new THREE.SphereGeometry(headRadius, 20, 20);
  const headMesh = new THREE.Mesh(headGeo, skinMat);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  headGroup.add(headMesh);

  const hairGeo = new THREE.SphereGeometry(headRadius * 1.04, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const hairMesh = new THREE.Mesh(hairGeo, hairMat);
  hairMesh.rotation.x = -0.25;
  hairMesh.castShadow = true;
  headGroup.add(hairMesh);

  const eyeGeo = new THREE.SphereGeometry(0.045, 10, 10);
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2 });
  const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
  leftEye.position.set(-0.11, -0.02, headRadius * 0.92);
  headGroup.add(leftEye);
  const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
  rightEye.position.set(0.11, -0.02, headRadius * 0.92);
  headGroup.add(rightEye);

  if (hatType === 'straw') {
    const strawMat = new THREE.MeshStandardMaterial({ color: 0xe9c46a, roughness: 0.75 });
    const brimGeo = new THREE.CylinderGeometry(0.48, 0.48, 0.05, 18);
    const brim = new THREE.Mesh(brimGeo, strawMat);
    brim.position.y = headRadius * 0.85;
    brim.castShadow = true;
    headGroup.add(brim);

    const crownGeo = new THREE.CylinderGeometry(0.22, 0.24, 0.16, 16);
    const crown = new THREE.Mesh(crownGeo, strawMat);
    crown.position.y = headRadius * 0.85 + 0.09;
    crown.castShadow = true;
    headGroup.add(crown);
  } else if (hatType === 'cap') {
    const capMat = new THREE.MeshStandardMaterial({ color: 0x3a86ff, roughness: 0.45 });
    const domeGeo = new THREE.SphereGeometry(0.32, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    const dome = new THREE.Mesh(domeGeo, capMat);
    dome.position.y = headRadius * 0.65;
    dome.castShadow = true;
    headGroup.add(dome);

    const visorGeo = new THREE.BoxGeometry(0.34, 0.04, 0.24);
    const visor = new THREE.Mesh(visorGeo, capMat);
    visor.position.set(0, headRadius * 0.68, 0.28);
    visor.castShadow = true;
    headGroup.add(visor);
  } else if (hatType === 'beret') {
    const beretMat = new THREE.MeshStandardMaterial({ color: 0x9b5de5, roughness: 0.5 });
    const beretGeo = new THREE.SphereGeometry(0.35, 16, 12);
    const beret = new THREE.Mesh(beretGeo, beretMat);
    beret.scale.set(1.05, 0.36, 1.05);
    beret.position.set(0.04, headRadius * 0.92, -0.02);
    beret.rotation.z = -0.18;
    beret.castShadow = true;
    headGroup.add(beret);

    const stemGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.08, 8);
    const stem = new THREE.Mesh(stemGeo, beretMat);
    stem.position.set(0.06, headRadius * 1.08, -0.02);
    headGroup.add(stem);
  }

  charGroup.add(headGroup);

  charGroup.userData = {
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    headGroup
  };

  return charGroup;
}

// 建立坐在腳踏車上的公仔（雙手往前握把手，雙腳用 sin 做踩踏板）
function createCyclist(config = {}) {
  const {
    bikeColor = 0xff595e,
    shirtColor = 0x1982c4,
    hairColor = 0x3d2314,
    hatType = 'cap',
    bagType = 'backpack',
    snackType = 'none'
  } = config;

  const cyclistGroup = new THREE.Group();
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.7 });
  const frameMat = new THREE.MeshStandardMaterial({ color: bikeColor, roughness: 0.4 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0xd9e2ec, metalness: 0.5, roughness: 0.3 });

  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.1, 16);
  wheelGeo.rotateZ(Math.PI / 2);

  const backWheel = new THREE.Mesh(wheelGeo, wheelMat);
  backWheel.position.set(0, 0.32, -0.45);
  backWheel.castShadow = true;
  cyclistGroup.add(backWheel);

  const frontWheel = new THREE.Mesh(wheelGeo, wheelMat);
  frontWheel.position.set(0, 0.32, 0.45);
  frontWheel.castShadow = true;
  cyclistGroup.add(frontWheel);

  const frameGeo = new THREE.BoxGeometry(0.12, 0.14, 0.92);
  const frameMesh = new THREE.Mesh(frameGeo, frameMat);
  frameMesh.position.set(0, 0.48, 0);
  frameMesh.castShadow = true;
  cyclistGroup.add(frameMesh);

  const barGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.64, 10);
  barGeo.rotateZ(Math.PI / 2);
  const handleBar = new THREE.Mesh(barGeo, metalMat);
  handleBar.position.set(0, 0.88, 0.42);
  handleBar.castShadow = true;
  cyclistGroup.add(handleBar);

  const crankPivot = new THREE.Group();
  crankPivot.position.set(0, 0.36, 0.05);
  const pedalGeo = new THREE.BoxGeometry(0.12, 0.04, 0.14);

  const leftPedal = new THREE.Group();
  leftPedal.position.set(-0.14, 0.16, 0);
  leftPedal.add(new THREE.Mesh(pedalGeo, metalMat));
  crankPivot.add(leftPedal);

  const rightPedal = new THREE.Group();
  rightPedal.position.set(0.14, -0.16, 0);
  rightPedal.add(new THREE.Mesh(pedalGeo, metalMat));
  crankPivot.add(rightPedal);
  cyclistGroup.add(crankPivot);

  const rider = createCharacter({ shirtColor, hairColor, hatType, bagType, snackType });
  rider.position.set(0, 0.34, -0.12);
  rider.rotation.x = 0.22;
  rider.userData.leftArmPivot.rotation.x = -1.22;
  rider.userData.leftArmPivot.rotation.z = -0.12;
  rider.userData.rightArmPivot.rotation.x = -1.22;
  rider.userData.rightArmPivot.rotation.z = 0.12;
  cyclistGroup.add(rider);

  cyclistGroup.userData = {
    crankPivot,
    leftPedal,
    rightPedal,
    rider,
    frontWheel,
    backWheel,
    pedalPhase: 0
  };

  return cyclistGroup;
}

// 依照自訂設定建立或更新玩家角色，並同步至多人伺服器
function spawnPlayer(playerConfig) {
  const prevPos = player.mesh ? player.mesh.position.clone() : new THREE.Vector3(0, 0, 12);
  if (player.mesh) {
    scene.remove(player.mesh);
  }
  const appearance = {
    shirtColor: playerConfig.shirtColor,
    hairColor: playerConfig.hairColor,
    hatType: playerConfig.hatType,
    bagType: playerConfig.bagType,
    snackType: playerConfig.snackType
  };
  const mesh = createCharacter(appearance);
  mesh.position.copy(prevPos);
  scene.add(mesh);

  player.mesh = mesh;
  player.nickname = playerConfig.nickname || '快樂旅人';
  player.appearance = appearance;
  player.targetPos = null;
  player.ridingBoat = null;
  player.boatLoopProgress = 0;
  player.greetCooldown = 0;
  player.isStarted = true;

  // 若已連上多人伺服器則廣播最新角色外型與座標
  broadcastPlayerAppearance();
  broadcastPlayerPosition(true);
}

// 查詢某點 (x, z) 是否位於可行走的平台或橋樑上（禁止走水面）
function getWalkableSurfaceAt(x, z) {
  for (let i = 0; i < walkableRects.length; i++) {
    const r = walkableRects[i];
    if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
      return { walkable: true, y: r.y };
    }
  }
  for (let i = 0; i < walkableBridges.length; i++) {
    const b = walkableBridges[i];
    const vx = b.x2 - b.x1;
    const vz = b.z2 - b.z1;
    const lenSq = vx * vx + vz * vz;
    if (lenSq > 0) {
      let t = ((x - b.x1) * vx + (z - b.z1) * vz) / lenSq;
      t = Math.max(0, Math.min(1, t));
      const projX = b.x1 + t * vx;
      const projZ = b.z1 + t * vz;
      const dist = Math.hypot(x - projX, z - projZ);
      if (dist <= b.halfWidth) {
        return { walkable: true, y: b.y };
      }
    }
  }
  return { walkable: false, y: -1.2 };
}

// 檢查某點 (x, z) 是否與房屋、樹木、長椅、路燈或其他路人/單車發生碰撞
function isBlockedByEntity(x, z, actorRadius = 0.45) {
  for (let i = 0; i < obstacles.length; i++) {
    const ob = obstacles[i];
    if (Math.hypot(x - ob.x, z - ob.z) < ob.radius + actorRadius) {
      return true;
    }
  }
  for (let i = 0; i < movers.length; i++) {
    const m = movers[i];
    const otherRadius = m.isCyclist ? 0.85 : 0.45;
    if (Math.hypot(x - m.mesh.position.x, z - m.mesh.position.z) < otherRadius + actorRadius) {
      return true;
    }
  }
  return false;
}

// 尋找離點擊點最近的安全可行走位置（避開水面與房屋/物品/人）
function findSafeDestination(hitX, hitZ) {
  const directSurf = getWalkableSurfaceAt(hitX, hitZ);
  if (directSurf.walkable && !isBlockedByEntity(hitX, hitZ, 0.45)) {
    return new THREE.Vector3(hitX, directSurf.y, hitZ);
  }

  let bestPos = null;
  let bestDist = Infinity;
  for (let r = 0.5; r <= 6.0; r += 0.5) {
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
      const cx = hitX + Math.cos(a) * r;
      const cz = hitZ + Math.sin(a) * r;
      const surf = getWalkableSurfaceAt(cx, cz);
      if (surf.walkable && !isBlockedByEntity(cx, cz, 0.45)) {
        const d = Math.hypot(cx - hitX, cz - hitZ);
        if (d < bestDist) {
          bestDist = d;
          bestPos = new THREE.Vector3(cx, surf.y, cz);
        }
      }
    }
    if (bestPos) return bestPos;
  }
  return null;
}

// 讓玩家點擊場景後設定移動目標點（若正在搭船則先下船再移動）
function setPlayerMoveTarget(worldPoint) {
  if (!player.isStarted || !player.mesh || !worldPoint) return;
  if (player.ridingBoat) {
    disembarkPlayerToSafeGround();
  }
  const safeTarget = findSafeDestination(worldPoint.x, worldPoint.z);
  if (safeTarget) {
    player.targetPos = safeTarget;
  }
}

// 隨機挑選一句問候語（「你好」、「天氣真好」、「下次見」）
function pickRandomGreeting() {
  const idx = Math.floor(Math.random() * GREETING_PHRASES.length);
  return GREETING_PHRASES[idx];
}

// 在指定 3D 位置建立短暫顯示的純文字問候
function spawnGreetingBubble(worldPos, text) {
  const layer = document.getElementById('greeting-layer');
  if (!layer) return;
  const el = document.createElement('div');
  el.className = 'greeting-bubble';
  el.textContent = text;
  layer.appendChild(el);

  greetings.push({
    el,
    worldPos: worldPos.clone(),
    life: 110
  });
}

// 偵測玩家與 NPC 或遠端玩家相遇並互相隨機問候
function checkEncountersAndGreet() {
  if (!player.isStarted || !player.mesh || player.ridingBoat) return;

  if (player.greetCooldown > 0) {
    player.greetCooldown--;
    return;
  }

  // 先檢查是否與線上其他同學相遇
  const remoteList = Object.values(remotePlayers);
  for (let i = 0; i < remoteList.length; i++) {
    const rp = remoteList[i];
    if (!rp.mesh || rp.greetCooldown > 0) continue;

    const dist = player.mesh.position.distanceTo(rp.mesh.position);
    if (dist < 2.3) {
      const playerSay = pickRandomGreeting();
      spawnGreetingBubble(
        new THREE.Vector3(player.mesh.position.x, player.mesh.position.y + 1.95, player.mesh.position.z),
        `${player.nickname} ${playerSay}`
      );
      if (typeof MP !== 'undefined' && typeof MP.chat === 'function') {
        MP.chat(playerSay);
      }
      player.greetCooldown = 220;
      rp.greetCooldown = 220;
      return;
    }
  }

  // 再檢查是否與場景中的 NPC 路人或單車騎士相遇
  for (let i = 0; i < movers.length; i++) {
    const m = movers[i];
    if (m.greetCooldown > 0) continue;

    const dist = player.mesh.position.distanceTo(m.mesh.position);
    if (dist < 2.3) {
      const playerSay = pickRandomGreeting();
      const npcSay = pickRandomGreeting();

      spawnGreetingBubble(
        new THREE.Vector3(player.mesh.position.x, player.mesh.position.y + 1.95, player.mesh.position.z),
        `${player.nickname} ${playerSay}`
      );
      spawnGreetingBubble(
        new THREE.Vector3(m.mesh.position.x, m.mesh.position.y + 1.95, m.mesh.position.z),
        `${m.name} ${npcSay}`
      );

      player.greetCooldown = 180;
      m.greetCooldown = 180;
      break;
    }
  }
}

// 更新所有純文字問候的螢幕座標與生命週期
function updateGreetings(cam) {
  for (let i = greetings.length - 1; i >= 0; i--) {
    const g = greetings[i];
    g.life--;
    g.worldPos.y += 0.004;

    if (g.life <= 0) {
      if (g.el && g.el.parentNode) {
        g.el.parentNode.removeChild(g.el);
      }
      greetings.splice(i, 1);
      continue;
    }

    if (cam) {
      const proj = g.worldPos.clone().project(cam);
      if (proj.z < 1) {
        const sx = (proj.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-proj.y * 0.5 + 0.5) * window.innerHeight;
        g.el.style.display = 'block';
        g.el.style.left = `${sx}px`;
        g.el.style.top = `${sy}px`;
        g.el.style.opacity = Math.min(1, g.life / 25).toFixed(2);
      } else {
        g.el.style.display = 'none';
      }
    }
  }
}

// 套用自然走路擺臂擺腿動畫（左右腳正負相反，手與同側腳相反）
function applyWalkingLimbAnimation(charMesh, phase, bobHeight = 0.04) {
  const legSwing = Math.sin(phase) * 0.55;
  const armSwing = -legSwing * 0.85;
  charMesh.userData.leftLegPivot.rotation.x = legSwing;
  charMesh.userData.rightLegPivot.rotation.x = -legSwing;
  charMesh.userData.leftArmPivot.rotation.x = armSwing;
  charMesh.userData.rightArmPivot.rotation.x = -armSwing;
  charMesh.position.y += Math.abs(Math.sin(phase)) * bobHeight;
}

// 更新玩家移動與防穿模推擠，並同步座標至多人伺服器
function updatePlayer() {
  if (!player.isStarted || !player.mesh) return;

  if (player.ridingBoat) {
    player.mesh.userData.leftLegPivot.rotation.x = -0.5;
    player.mesh.userData.rightLegPivot.rotation.x = -0.5;
    updatePlayerNameTag(camera, renderer);
    return;
  }

  const prevX = player.mesh.position.x;
  const prevZ = player.mesh.position.z;

  if (player.targetPos) {
    const dx = player.targetPos.x - player.mesh.position.x;
    const dz = player.targetPos.z - player.mesh.position.z;
    const dist = Math.hypot(dx, dz);

    if (dist < 0.14) {
      player.targetPos = null;
      player.mesh.userData.leftLegPivot.rotation.x = 0;
      player.mesh.userData.rightLegPivot.rotation.x = 0;
      player.mesh.userData.leftArmPivot.rotation.x = 0;
      player.mesh.userData.rightArmPivot.rotation.x = 0;
      broadcastPlayerPosition(true);
    } else {
      const nx = dx / dist;
      const nz = dz / dist;
      const nextX = player.mesh.position.x + nx * player.speed;
      const nextZ = player.mesh.position.z + nz * player.speed;

      const nextSurf = getWalkableSurfaceAt(nextX, nextZ);
      if (nextSurf.walkable && !isBlockedByEntity(nextX, nextZ, 0.45)) {
        player.mesh.position.x = nextX;
        player.mesh.position.z = nextZ;
        player.mesh.position.y = nextSurf.y;
        player.mesh.rotation.y = Math.atan2(nx, nz);
        player.walkPhase += 0.17;
        applyWalkingLimbAnimation(player.mesh, player.walkPhase, 0.035);
        broadcastPlayerPosition(false);
      } else {
        player.mesh.position.x = prevX;
        player.mesh.position.z = prevZ;
        player.targetPos = null;
        broadcastPlayerPosition(true);
      }
    }
  }

  obstacles.forEach(ob => {
    const pushDx = player.mesh.position.x - ob.x;
    const pushDz = player.mesh.position.z - ob.z;
    const d = Math.hypot(pushDx, pushDz);
    const minDist = ob.radius + 0.45;
    if (d > 0.0001 && d < minDist) {
      const pushOut = minDist - d;
      const candidateX = player.mesh.position.x + (pushDx / d) * pushOut;
      const candidateZ = player.mesh.position.z + (pushDz / d) * pushOut;
      if (getWalkableSurfaceAt(candidateX, candidateZ).walkable) {
        player.mesh.position.x = candidateX;
        player.mesh.position.z = candidateZ;
      }
    }
  });

  checkEncountersAndGreet();
  updatePlayerNameTag(camera, renderer);
}

// 更新本地玩家頭頂純文字暱稱位置
function updatePlayerNameTag(cam, rend) {
  const tagEl = document.getElementById('player-name-tag');
  if (!tagEl || !player.isStarted || !player.mesh || !cam || !rend) return;

  const headWorld = new THREE.Vector3(
    player.mesh.position.x,
    player.mesh.position.y + 1.72,
    player.mesh.position.z
  );
  headWorld.project(cam);

  if (headWorld.z < 1) {
    const sx = (headWorld.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-headWorld.y * 0.5 + 0.5) * window.innerHeight;
    tagEl.style.display = 'block';
    tagEl.style.left = `${sx}px`;
    tagEl.style.top = `${sy}px`;
    tagEl.textContent = player.nickname;
  } else {
    tagEl.style.display = 'none';
  }
}

// 初始化多個走路路人與騎腳踏車公仔，設定各自從一個點移動到下一個點的路徑
function initMovers() {
  const path1 = [
    new THREE.Vector3(-16, 0, -12),
    new THREE.Vector3(-7, 0.05, -12),
    new THREE.Vector3(5, 0.05, -12),
    new THREE.Vector3(14, 0, -12)
  ];

  const path2 = [
    new THREE.Vector3(0, 0, 14),
    new THREE.Vector3(-4, 0.05, 7),
    new THREE.Vector3(-10, 0.05, -3),
    new THREE.Vector3(-15, 0, -9)
  ];

  const path3 = [
    new THREE.Vector3(14, 0, -10),
    new THREE.Vector3(10, 0.05, -3),
    new THREE.Vector3(4, 0.05, 7),
    new THREE.Vector3(0, 0, 13)
  ];

  const pathLoop = [
    new THREE.Vector3(14, 0, -10),
    new THREE.Vector3(10, 0.05, -3),
    new THREE.Vector3(4, 0.05, 7),
    new THREE.Vector3(0, 0, 12),
    new THREE.Vector3(-4, 0.05, 7),
    new THREE.Vector3(-10, 0.05, -3),
    new THREE.Vector3(-14, 0, -10),
    new THREE.Vector3(-7, 0.05, -12),
    new THREE.Vector3(5, 0.05, -12)
  ];

  const cyclist1 = createCyclist({
    bikeColor: 0xff595e,
    shirtColor: 0x1982c4,
    hairColor: 0x2b2d42,
    hatType: 'cap',
    bagType: 'backpack',
    snackType: 'none'
  });
  cyclist1.position.copy(pathLoop[0]);
  scene.add(cyclist1);
  movers.push({
    name: '單車小帥',
    mesh: cyclist1,
    waypoints: pathLoop,
    currentTarget: 1,
    speed: 0.09,
    isCyclist: true,
    loop: true,
    greetCooldown: 0
  });

  const cyclist2 = createCyclist({
    bikeColor: 0xffca3a,
    shirtColor: 0x8338ec,
    hairColor: 0xe63946,
    hatType: 'straw',
    bagType: 'none',
    snackType: 'jelly'
  });
  cyclist2.position.copy(path1[3]);
  scene.add(cyclist2);
  movers.push({
    name: '果凍騎士',
    mesh: cyclist2,
    waypoints: [...path1].reverse(),
    currentTarget: 1,
    speed: 0.08,
    isCyclist: true,
    loop: false,
    direction: 1,
    greetCooldown: 0
  });

  const walker1 = createCharacter({
    shirtColor: 0xff758f,
    hairColor: 0x5c3a21,
    hatType: 'straw',
    bagType: 'backpack',
    snackType: 'chips'
  });
  walker1.position.copy(path1[0]);
  scene.add(walker1);
  movers.push({
    name: '洋芋片小美',
    mesh: walker1,
    waypoints: path1,
    currentTarget: 1,
    speed: 0.035,
    isCyclist: false,
    loop: false,
    direction: 1,
    walkPhase: 0,
    greetCooldown: 0
  });

  const walker2 = createCharacter({
    shirtColor: 0x4cc9f0,
    hairColor: 0xf4a261,
    hatType: 'beret',
    bagType: 'crossbody',
    snackType: 'chocolate'
  });
  walker2.position.copy(path2[0]);
  scene.add(walker2);
  movers.push({
    name: '巧克力阿奇',
    mesh: walker2,
    waypoints: path2,
    currentTarget: 1,
    speed: 0.03,
    isCyclist: false,
    loop: false,
    direction: 1,
    walkPhase: 1.8,
    greetCooldown: 0
  });

  const walker3 = createCharacter({
    shirtColor: 0x52b788,
    hairColor: 0x1d1e2c,
    hatType: 'cap',
    bagType: 'tote',
    snackType: 'jelly'
  });
  walker3.position.copy(path3[0]);
  scene.add(walker3);
  movers.push({
    name: '提袋小綠',
    mesh: walker3,
    waypoints: path3,
    currentTarget: 1,
    speed: 0.032,
    isCyclist: false,
    loop: false,
    direction: 1,
    walkPhase: 3.1,
    greetCooldown: 0
  });
}

// 每一幀更新所有 NPC 路人與騎腳踏車公仔的位置與動作
function updateMovers() {
  movers.forEach(m => {
    if (m.greetCooldown > 0) {
      m.greetCooldown--;
    }

    const target = m.waypoints[m.currentTarget];
    const dist = m.mesh.position.distanceTo(target);

    if (dist < 0.15) {
      if (m.loop) {
        m.currentTarget = (m.currentTarget + 1) % m.waypoints.length;
      } else {
        m.currentTarget += m.direction;
        if (m.currentTarget >= m.waypoints.length) {
          m.direction = -1;
          m.currentTarget = m.waypoints.length - 2;
        } else if (m.currentTarget < 0) {
          m.direction = 1;
          m.currentTarget = 1;
        }
      }
    } else {
      const dir = new THREE.Vector3().subVectors(target, m.mesh.position).normalize();
      m.mesh.position.addScaledVector(dir, m.speed);
      m.mesh.lookAt(target);

      if (!m.isCyclist) {
        m.walkPhase += 0.16;
        const baseY = m.mesh.position.y;
        applyWalkingLimbAnimation(m.mesh, m.walkPhase, 0.04);
        m.mesh.position.y = baseY + Math.abs(Math.sin(m.walkPhase)) * 0.04;
      } else {
        const data = m.mesh.userData;
        data.pedalPhase += 0.22;
        const pedalSin = Math.sin(data.pedalPhase);
        const pedalCos = Math.cos(data.pedalPhase);

        data.crankPivot.rotation.x = -data.pedalPhase;
        data.leftPedal.rotation.x = data.pedalPhase;
        data.rightPedal.rotation.x = data.pedalPhase;

        data.rider.userData.leftLegPivot.rotation.x = -0.65 + pedalSin * 0.45;
        data.rider.userData.rightLegPivot.rotation.x = -0.65 - pedalSin * 0.45;
        data.rider.userData.leftArmPivot.rotation.x = -1.22 + pedalCos * 0.03;
        data.rider.userData.rightArmPivot.rotation.x = -1.22 - pedalCos * 0.03;

        data.frontWheel.rotation.x += 0.18;
        data.backWheel.rotation.x += 0.18;
      }
    }
  });
}