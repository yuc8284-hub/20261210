// 宣告 Three.js 渲染器變數
let renderer;
// 宣告 Three.js 透視攝影機變數
let camera;
// 宣告 Three.js 射線投射器，用來偵測滑鼠點擊的船隻或地面位置
let raycaster;

// 定義 viewSize 變數控制攝影機距離，以滑鼠滾輪調整縮放程度
let viewSize = 48;
// 定義攝影機水平旋轉角，初始設為右上方 45 度（Math.PI / 4）
let camAngle = Math.PI / 4;
// 定義攝影機垂直俯視角度（度數），初始設為 35 度
let camElevationDeg = 35;

// 記錄滑鼠左鍵拖曳與點擊座標，用來區分「點擊」與「拖曳旋轉」
let prevMouseX = 0;
let pressX = 0;
let pressY = 0;
let wasDragged = false;

// p5.js 初始化函式
function setup() {
  // 建立全視窗 p5 畫布以接收滑鼠事件
  let cnv = createCanvas(windowWidth, windowHeight);
  // 將 p5 畫布定位在左上角 (0, 0)
  cnv.position(0, 0);
  // 設定 z-index 讓 p5 畫布位於最上層接收滑鼠互動
  cnv.style('z-index', '1');
  // 清除 p5 畫布預設背景使其透明
  clear();

  // 建立 Three.js WebGL 渲染器並開啟抗鋸齒
  renderer = new THREE.WebGLRenderer({ antialias: true });
  // 設定渲染器輸出大小與視窗相同
  renderer.setSize(windowWidth, windowHeight);
  // 設定裝置像素比例以提升畫面清晰度
  renderer.setPixelRatio(window.devicePixelRatio);
  // 啟用渲染器陰影映射功能
  renderer.shadowMap.enabled = true;
  // 設定柔和陰影類型（PCFSoftShadowMap）
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // 將 Three.js 畫布元素加入網頁 body
  document.body.appendChild(renderer.domElement);

  // 建立透視攝影機（FOV 45 度、長寬比、近裁剪面 0.1、遠裁剪面 1000）
  camera = new THREE.PerspectiveCamera(45, windowWidth / windowHeight, 0.1, 1000);
  // 建立射線投射器實例
  raycaster = new THREE.Raycaster();

  // 呼叫 scene.js 的 initScene() 建立 3D 遊樂園場景與預設畫面
  initScene();
  // 啟動老師全班共用伺服器多人連線
  initMultiplayer();
  // 更新攝影機初始位置
  updateCameraPosition();
  // 綁定自訂角色面板、搭船對話框、聊天欄與晝夜切換按鈕事件
  bindUIEvents();
}

// 綁定介面按鈕與表單事件
function bindUIEvents() {
  const openBtn = document.getElementById('open-setup-btn');
  const startBtn = document.getElementById('start-game-btn');
  const modal = document.getElementById('char-setup-modal');

  if (openBtn && modal) {
    openBtn.addEventListener('click', () => {
      modal.style.display = 'flex';
    });
  }

  if (startBtn && modal) {
    startBtn.addEventListener('click', () => {
      const nicknameInput = document.getElementById('cfg-nickname');
      const shirtHex = document.getElementById('cfg-shirt').value.replace('#', '0x');
      const hairHex = document.getElementById('cfg-hair').value.replace('#', '0x');
      const hatType = document.getElementById('cfg-hat').value;
      const bagType = document.getElementById('cfg-bag').value;
      const snackType = document.getElementById('cfg-snack').value;

      spawnPlayer({
        nickname: nicknameInput.value.trim() || '快樂旅人',
        shirtColor: parseInt(shirtHex, 16),
        hairColor: parseInt(hairHex, 16),
        hatType,
        bagType,
        snackType
      });

      modal.style.display = 'none';
    });
  }

  const nightBtn = document.getElementById('toggle-night-btn');
  if (nightBtn) {
    nightBtn.addEventListener('click', () => {
      toggleNightMode();
    });
  }

  const yesBtn = document.getElementById('board-yes-btn');
  if (yesBtn) {
    yesBtn.addEventListener('click', () => {
      confirmBoardBoat();
    });
  }

  const noBtn = document.getElementById('board-no-btn');
  if (noBtn) {
    noBtn.addEventListener('click', () => {
      cancelBoardBoat();
    });
  }

  const disBtn = document.getElementById('disembark-btn');
  if (disBtn) {
    disBtn.addEventListener('click', () => {
      disembarkPlayerToSafeGround();
    });
  }

  // 綁定右下角多人聊天發送事件
  const chatInput = document.getElementById('mp-chat-input');
  const chatSendBtn = document.getElementById('mp-chat-send');
  if (chatSendBtn && chatInput) {
    chatSendBtn.addEventListener('click', () => {
      sendMultiplayerChat(chatInput.value);
      chatInput.value = '';
    });
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        sendMultiplayerChat(chatInput.value);
        chatInput.value = '';
      }
    });
  }
}

// p5.js 主繪圖迴圈
function draw() {
  // 依滑鼠游標上下位置（mouseY）將俯視角度映射在 50 度到 20 度之間
  camElevationDeg = map(mouseY, 0, height, 50, 20, true);

  // 根據最新角度與 viewSize 更新透視攝影機位置
  updateCameraPosition();

  // 更新河上船隻繞島航行
  updateBoats();

  // 更新 NPC 路人與騎腳踏車公仔
  updateMovers();

  // 更新本地玩家移動與防穿模碰撞
  updatePlayer();

  // 更新遠端連線玩家的平滑移動與頭頂純文字暱稱
  updateRemotePlayers(camera);

  // 更新人物相遇與聊天純文字氣泡
  updateGreetings(camera);

  // 渲染 3D 場景畫面
  renderer.render(scene, camera);
}

// 計算並更新透視攝影機空間座標的函式
function updateCameraPosition() {
  const elevRad = radians(camElevationDeg);
  const horizontalDist = viewSize * cos(elevRad);
  const camY = viewSize * sin(elevRad);
  const camX = horizontalDist * sin(camAngle);
  const camZ = horizontalDist * cos(camAngle);

  camera.position.set(camX, camY, camZ);
  camera.lookAt(0, 0, 0);
}

// 滑鼠按下事件函式
function mousePressed() {
  if (mouseButton === LEFT) {
    prevMouseX = mouseX;
    pressX = mouseX;
    pressY = mouseY;
    wasDragged = false;
  }
}

// 滑鼠拖曳事件函式
function mouseDragged() {
  if (mouseButton === LEFT) {
    let deltaX = mouseX - prevMouseX;
    camAngle -= deltaX * 0.008;
    prevMouseX = mouseX;
    if (Math.hypot(mouseX - pressX, mouseY - pressY) > 6) {
      wasDragged = true;
    }
  }
}

// 滑鼠放開事件函式：先偵測是否點到船隻，其次偵測可行走地面，點到空白處則切換夜晚
function mouseReleased() {
  if (mouseButton === LEFT && !wasDragged) {
    const ndc = new THREE.Vector2(
      (mouseX / width) * 2 - 1,
      -(mouseY / height) * 2 + 1
    );
    raycaster.setFromCamera(ndc, camera);

    const boatHits = raycaster.intersectObjects(boatHitMeshes, false);
    if (boatHits.length > 0 && boatHits[0].object.userData.boatRef) {
      promptBoardBoat(boatHits[0].object.userData.boatRef);
      return;
    }

    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(groundPlane, hitPoint)) {
      const surf = getWalkableSurfaceAt(hitPoint.x, hitPoint.z);
      if (surf.walkable) {
        setPlayerMoveTarget(hitPoint);
      } else {
        toggleNightMode();
      }
    }
  }
}

// 鍵盤快捷鍵：按 N 切換白天與夜晚（輸入聊天文字時不觸發）
function keyPressed() {
  if (document.activeElement && document.activeElement.tagName === 'INPUT') {
    return;
  }
  if (key === 'n' || key === 'N') {
    toggleNightMode();
  }
}

// 滑鼠滾輪事件函式，改變 viewSize 縮放畫面
function mouseWheel(event) {
  viewSize += event.delta * 0.03;
  viewSize = constrain(viewSize, 20, 100);
  return false;
}

// 視窗大小改變事件函式，自動調整畫布與攝影機比例
function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  camera.aspect = windowWidth / windowHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(windowWidth, windowHeight);
}