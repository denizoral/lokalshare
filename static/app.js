const createRoomButton = document.querySelector("#create-room-button");
const newRoomButton = document.querySelector("#new-room-button");
const themeToggleButtons = document.querySelectorAll(".theme-toggle");
const joinRoomForm = document.querySelector("#join-room-form");
const joinRoomInput = document.querySelector("#join-room-input");
const joinMessage = document.querySelector("#join-message");
const nearbyStatus = document.querySelector("#nearby-status");
const nearbyList = document.querySelector("#nearby-list");
const homeView = document.querySelector("#home-view");
const unavailableView = document.querySelector("#unavailable-view");
const roomView = document.querySelector("#room-view");
const roomTitle = document.querySelector("#room-title");
const roomCode = document.querySelector("#room-code");
const copyLinkButton = document.querySelector("#copy-link-button");
const connectionStatus = document.querySelector("#connection-status");
const peerCount = document.querySelector("#peer-count");
const queuedCount = document.querySelector("#queued-count");
const peerStateLabel = document.querySelector("#peer-state-label");
const peerList = document.querySelector("#peer-list");
const fileList = document.querySelector("#file-list");
const receivedList = document.querySelector("#received-list");
const receivedStateLabel = document.querySelector("#received-state-label");
const fileInput = document.querySelector("#file-input");
const chooseFilesButton = document.querySelector("#choose-files-button");
const clearQueueButton = document.querySelector("#clear-queue-button");
const dropZone = document.querySelector("#drop-zone");

const chunkSize = 256 * 1024;
const relayChunkSize = 1024 * 1024;
const maxBufferedAmount = 8 * 1024 * 1024;
const maxSocketBufferedAmount = 64 * 1024 * 1024;
const progressRenderIntervalMs = 250;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const themeIcons = {
  light: `
    <svg class="theme-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 4V2"></path>
      <path d="M12 22v-2"></path>
      <path d="m4.93 4.93 1.41 1.41"></path>
      <path d="m17.66 17.66 1.41 1.41"></path>
      <path d="M2 12h2"></path>
      <path d="M20 12h2"></path>
      <path d="m6.34 17.66-1.41 1.41"></path>
      <path d="m19.07 4.93-1.41 1.41"></path>
      <circle cx="12" cy="12" r="4"></circle>
    </svg>
  `,
  dark: `
    <svg class="theme-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20.99 12.73A8.5 8.5 0 1 1 11.27 3.01 6.8 6.8 0 0 0 20.99 12.73Z"></path>
    </svg>
  `
};
const roomId = getRoomId();
const discoveryDeviceId = getStoredDeviceId();
const discoveryDeviceName = getStoredDeviceName();
const peers = new Set();
let nearbyDevices = [];
const queuedFiles = [];
const activePeerSends = new Set();
const peerConnections = new Map();
const dataChannels = new Map();
const peerDiagnostics = new Map();
const activeIncomingTransfers = new Map();
const receivedTransfers = [];
const configuredChannels = new WeakSet();
let clientConfig = {
  ice_servers: []
};
let socket;
let discoverySocket;
let localPeerId = null;
let roomPollTimer = null;
let discoveryHeartbeatTimer = null;
let isDiscovering = false;
let queuedRenderTimer = null;
let receivedRenderTimer = null;

initTheme();
createRoomButton.addEventListener("click", createRoom);
newRoomButton.addEventListener("click", createRoom);
themeToggleButtons.forEach((button) => {
  button.addEventListener("click", toggleTheme);
});

joinRoomForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const requestedRoomId = joinRoomInput.value.trim();

  if (!requestedRoomId) {
    setJoinMessage("Enter a room code.");
    return;
  }

  setJoinMessage("Checking room...");

  try {
    const response = await fetch(`/api/rooms/${encodeURIComponent(requestedRoomId)}`);

    if (!response.ok) {
      setJoinMessage("That room is not active.");
      return;
    }

    window.location.href = `/r/${encodeURIComponent(requestedRoomId)}`;
  } catch {
    setJoinMessage("Could not reach the server.");
  }
});

copyLinkButton.addEventListener("click", async () => {
  await navigator.clipboard.writeText(window.location.href);
  copyLinkButton.textContent = "Copied";

  window.setTimeout(() => {
    copyLinkButton.textContent = "Copy link";
  }, 1400);
});

chooseFilesButton.addEventListener("click", (event) => {
  event.stopPropagation();
  fileInput.click();
});

fileInput.addEventListener("change", () => {
  addFiles(fileInput.files);
  fileInput.value = "";
});

clearQueueButton.addEventListener("click", () => {
  queuedFiles.length = 0;
  renderQueuedFiles();
  renderPeers();
});

dropZone.addEventListener("click", () => {
  fileInput.click();
});

dropZone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    fileInput.click();
  }
});

dropZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  dropZone.classList.add("drag-over");
});

dropZone.addEventListener("dragleave", () => {
  dropZone.classList.remove("drag-over");
});

dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropZone.classList.remove("drag-over");
  addFiles(event.dataTransfer.files);
});

if (roomId) {
  showRoom(roomId);
} else {
  renderHome();
}

async function createRoom(event) {
  const button = event?.currentTarget;
  const originalLabel = button?.textContent;

  setJoinMessage("");

  if (button) {
    button.disabled = true;
    button.textContent = "Creating";
  }

  try {
    const response = await fetch("/api/rooms", {
      method: "POST"
    });

    const data = await response.json();
    window.location.href = `/r/${encodeURIComponent(data.room_id)}`;
  } catch {
    setJoinMessage("Could not create a room.");

    if (button) {
      button.disabled = false;
      button.textContent = originalLabel;
    }
  }
}

function getRoomId() {
  const match = window.location.pathname.match(/^\/r\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : null;
}

function renderHome() {
  stopRoomPoll();
  startDiscovery();
  renderNearbyDevices();
  homeView.hidden = false;
  unavailableView.hidden = true;
  roomView.hidden = true;
}

function renderUnavailable() {
  stopRoomPoll();
  startDiscovery();
  homeView.hidden = true;
  unavailableView.hidden = false;
  roomView.hidden = true;
}

async function showRoom(id) {
  stopDiscovery();
  homeView.hidden = true;
  unavailableView.hidden = true;
  roomView.hidden = false;
  roomTitle.textContent = id;
  roomCode.textContent = id;
  renderQueuedFiles();
  renderReceivedFiles();
  renderPeers();
  setConnectionStatus("Checking", "");

  try {
    clientConfig = await loadClientConfig();
    const response = await fetch(`/api/rooms/${encodeURIComponent(id)}`);

    if (!response.ok) {
      renderUnavailable();
      return;
    }

    const room = await response.json();
    syncPeers(room.peers || []);
    connectToRoom(id);
    startRoomPoll(id);
  } catch {
    setConnectionStatus("Offline", "error");
  }
}

async function loadClientConfig() {
  const response = await fetch("/api/client-config");

  if (!response.ok) {
    return {
      ice_servers: []
    };
  }

  return response.json();
}

function connectToRoom(id) {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${protocol}://${window.location.host}/ws/rooms/${encodeURIComponent(id)}`);
  socket.binaryType = "arraybuffer";

  socket.addEventListener("open", () => {
    setConnectionStatus("Connected", "online");
  });

  socket.addEventListener("message", (event) => {
    handleSocketMessage(event);
  });

  socket.addEventListener("close", () => {
    setConnectionStatus("Disconnected", "error");
  });

  socket.addEventListener("error", () => {
    setConnectionStatus("Error", "error");
  });
}

function startDiscovery() {
  if (!nearbyList || discoverySocket?.readyState === WebSocket.OPEN || discoverySocket?.readyState === WebSocket.CONNECTING) {
    return;
  }

  isDiscovering = true;
  setNearbyStatus("Searching");
  renderNearbyDevices();

  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  discoverySocket = new WebSocket(`${protocol}://${window.location.host}/ws/discovery`);

  discoverySocket.addEventListener("open", () => {
    setNearbyStatus("Searching");
    discoverySocket.send(JSON.stringify({
      type: "register",
      device_id: discoveryDeviceId,
      name: discoveryDeviceName
    }));

    discoveryHeartbeatTimer = window.setInterval(() => {
      if (discoverySocket?.readyState === WebSocket.OPEN) {
        discoverySocket.send(JSON.stringify({
          type: "heartbeat"
        }));
      }
    }, 15000);
  });

  discoverySocket.addEventListener("message", (event) => {
    handleDiscoveryMessage(JSON.parse(event.data));
  });

  discoverySocket.addEventListener("close", () => {
    stopDiscoveryHeartbeat();
    nearbyDevices = [];
    isDiscovering = false;
    setNearbyStatus("Offline");
    renderNearbyDevices();
  });

  discoverySocket.addEventListener("error", () => {
    setNearbyStatus("Unavailable");
  });
}

function stopDiscovery() {
  stopDiscoveryHeartbeat();

  if (discoverySocket) {
    discoverySocket.close();
    discoverySocket = null;
  }
}

function stopDiscoveryHeartbeat() {
  if (discoveryHeartbeatTimer) {
    window.clearInterval(discoveryHeartbeatTimer);
    discoveryHeartbeatTimer = null;
  }
}

function handleDiscoveryMessage(message) {
  if (message.type === "nearby-state") {
    nearbyDevices = message.devices || [];
    isDiscovering = false;
    setNearbyStatus(nearbyDevices.length === 0 ? "None found" : `${nearbyDevices.length} found`);
    renderNearbyDevices();
    return;
  }

  if (message.type === "incoming-room" && message.room?.room_id) {
    window.location.href = `/r/${encodeURIComponent(message.room.room_id)}`;
  }
}

function renderNearbyDevices() {
  if (!nearbyList) {
    return;
  }

  nearbyList.innerHTML = "";

  if (isDiscovering) {
    nearbyList.appendChild(loadingItem("Scanning nearby devices"));
    return;
  }

  if (nearbyDevices.length === 0) {
    nearbyList.appendChild(emptyItem("No nearby devices"));
    return;
  }

  nearbyDevices.forEach((device) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    const meta = document.createElement("span");
    const button = document.createElement("button");

    name.className = "peer-name";
    meta.className = "peer-meta";
    button.className = "nearby-connect";
    button.type = "button";
    name.textContent = device.name;
    meta.textContent = device.network_label || "Same detected network";
    button.textContent = "Connect";
    button.addEventListener("click", () => inviteNearbyDevice(device.id, button));

    item.append(name, meta, button);
    nearbyList.appendChild(item);
  });
}

async function inviteNearbyDevice(deviceId, button) {
  button.disabled = true;
  button.textContent = "Connecting";
  setNearbyStatus("Creating room");

  try {
    const response = await fetch("/api/discovery/invite", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        device_id: discoveryDeviceId,
        target_device_id: deviceId
      })
    });

    if (!response.ok) {
      setNearbyStatus("Unavailable");
      button.disabled = false;
      button.textContent = "Connect";
      return;
    }

    const room = await response.json();
    window.location.href = `/r/${encodeURIComponent(room.room_id)}`;
  } catch {
    setNearbyStatus("Offline");
    button.disabled = false;
    button.textContent = "Connect";
  }
}

async function handleSocketMessage(event) {
  if (typeof event.data !== "string") {
    await handleRelayBinaryMessage(event.data);
    return;
  }

  const message = JSON.parse(event.data);

  if (message.type === "room-state") {
    localPeerId = message.peer_id;
    syncPeers(message.peers);
    return;
  }

  if (message.type === "peer-joined") {
    if (!peers.has(message.peer_id)) {
      peers.add(message.peer_id);
      renderPeers();
    }
    return;
  }

  if (message.type === "peer-left") {
    if (peers.delete(message.peer_id)) {
      renderPeers();
    }
    return;
  }

  if (message.type === "peer-unavailable") {
    if (peers.delete(message.peer_id)) {
      renderPeers();
    }
    return;
  }

  if (message.type === "relay-file-start" || message.type === "relay-file-end") {
    handleRelayControlMessage(message);
    return;
  }

  if (message.type === "webrtc-offer") {
    handleWebRtcOffer(message);
    return;
  }

  if (message.type === "webrtc-answer") {
    handleWebRtcAnswer(message);
    return;
  }

  if (message.type === "webrtc-ice") {
    handleWebRtcIce(message);
  }
}

function setConnectionStatus(label, tone) {
  connectionStatus.textContent = label;
  connectionStatus.classList.toggle("loading", !tone);
  connectionStatus.classList.toggle("online", tone === "online");
  connectionStatus.classList.toggle("error", tone === "error");
}

function setJoinMessage(message) {
  joinMessage.textContent = message;
}

function setNearbyStatus(message) {
  if (nearbyStatus) {
    nearbyStatus.textContent = message;
  }
}

function initTheme() {
  const theme = window.localStorage.getItem("lokalshare.theme") || "dark";
  setTheme(theme);
}

function toggleTheme() {
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
}

function setTheme(theme) {
  const normalizedTheme = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = normalizedTheme;
  window.localStorage.setItem("lokalshare.theme", normalizedTheme);

  themeToggleButtons.forEach((button) => {
    const targetTheme = normalizedTheme === "dark" ? "light" : "dark";
    button.innerHTML = themeIcons[targetTheme];
    button.setAttribute("aria-label", `Switch to ${targetTheme} mode`);
    button.title = `Switch to ${targetTheme} mode`;
  });
}

function startRoomPoll(id) {
  stopRoomPoll();

  roomPollTimer = window.setInterval(async () => {
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(id)}`);

      if (!response.ok) {
        renderUnavailable();
        return;
      }

      const room = await response.json();
      syncPeers(room.peers || []);
    } catch {
      setConnectionStatus("Disconnected", "error");
    }
  }, 2500);
}

function stopRoomPoll() {
  if (roomPollTimer) {
    window.clearInterval(roomPollTimer);
    roomPollTimer = null;
  }
}

function syncPeers(peerIds) {
  const nextPeers = new Set();

  peerIds.forEach((peerId) => {
    if (peerId !== localPeerId) {
      nextPeers.add(peerId);
    }
  });

  if (setsMatch(peers, nextPeers)) {
    return false;
  }

  peers.clear();
  nextPeers.forEach((peerId) => {
    peers.add(peerId);
  });

  renderPeers();
  return true;
}

function addFiles(files) {
  Array.from(files).forEach((file) => {
    queuedFiles.push({
      id: createId(),
      file,
      name: file.name,
      size: file.size,
      type: file.type || "application/octet-stream",
      status: "Queued",
      sentBytes: 0,
      startedAt: null,
      completed: false
    });
  });

  renderQueuedFiles();
  renderPeers();
}

function renderQueuedFiles() {
  const pendingFiles = queuedFiles.filter((file) => !file.completed);
  const queuedFileIds = new Set(queuedFiles.map((file) => file.id));

  queuedCount.textContent = pendingFiles.length;

  if (queuedFiles.length === 0) {
    if (!fileList.querySelector(".empty-state")) {
      fileList.replaceChildren(emptyItem("No files queued"));
    }
    return;
  }

  fileList.querySelectorAll(".empty-state").forEach((item) => {
    item.remove();
  });

  let nextNode = fileList.firstElementChild;

  queuedFiles.forEach((file) => {
    let item = fileList.querySelector(`[data-file-id="${file.id}"]`);

    if (!item) {
      item = createQueuedFileItem(file);
    }

    updateQueuedFileItem(item, file);

    if (item !== nextNode) {
      fileList.insertBefore(item, nextNode);
    } else {
      nextNode = nextNode.nextElementSibling;
    }
  });

  fileList.querySelectorAll("[data-file-id]").forEach((item) => {
    if (!queuedFileIds.has(item.dataset.fileId)) {
      item.remove();
    }
  });
}

function createQueuedFileItem(file) {
  const item = document.createElement("li");
  const name = document.createElement("span");
  const meta = document.createElement("span");
  const progress = progressBar(file.sentBytes, file.size);

  item.dataset.fileId = file.id;
  name.className = "file-name";
  meta.className = "file-meta";
  item.append(name, meta, progress);
  return item;
}

function updateQueuedFileItem(item, file) {
  const name = item.querySelector(".file-name");
  const meta = item.querySelector(".file-meta");
  const progressFill = item.querySelector(".progress-fill");

  item.classList.toggle("completed-file", Boolean(file.completed));
  setTextIfChanged(name, file.name);
  setTextIfChanged(meta, file.sentBytes > 0
    ? `${formatBytes(file.sentBytes)} of ${formatBytes(file.size)} / ${file.status}`
    : `${formatBytes(file.size)} / ${file.status}`);
  progressFill.style.width = `${progressPercentage(file.sentBytes, file.size)}%`;
}

function renderPeers() {
  const hasPendingFiles = queuedFiles.some((file) => !file.completed);

  peerCount.textContent = peers.size;
  peerStateLabel.textContent = peers.size === 1 ? "1 connected" : `${peers.size} connected`;
  peerList.innerHTML = "";

  const localItem = document.createElement("li");
  const localName = document.createElement("span");
  const localMeta = document.createElement("span");

  localItem.className = "local-peer";
  localName.className = "peer-name";
  localMeta.className = "peer-meta";
  localName.textContent = "This device";
  localMeta.textContent = localPeerId ? `Online / ${localPeerId}` : "Online";
  localItem.append(localName, localMeta);
  peerList.appendChild(localItem);

  if (peers.size === 0) {
    peerList.appendChild(emptyItem("Waiting for devices"));
    return;
  }

  peers.forEach((peerId) => {
    const isPeerSending = activePeerSends.has(peerId);
    const item = document.createElement("li");
    const name = document.createElement("span");
    const meta = document.createElement("span");
    const actions = document.createElement("div");
    const p2pButton = document.createElement("button");
    const fastButton = document.createElement("button");

    name.className = "peer-name";
    meta.className = "peer-meta";
    actions.className = "peer-actions";
    p2pButton.className = "send-button secondary-send";
    p2pButton.type = "button";
    fastButton.className = "send-button fast-send";
    fastButton.type = "button";

    name.textContent = peerId;
    meta.textContent = peerTransferLabel(peerId);
    p2pButton.textContent = isPeerSending ? "Sending" : hasPendingFiles ? "P2P send" : "Add files first";
    p2pButton.disabled = isPeerSending || !hasPendingFiles;
    p2pButton.title = hasPendingFiles ? "Send directly over WebRTC when available." : "Choose or drop files before sending.";
    p2pButton.addEventListener("click", () => sendQueueToPeer(peerId));
    fastButton.textContent = isPeerSending ? "Sending" : hasPendingFiles ? "Fast send" : "Add files first";
    fastButton.title = hasPendingFiles ? "Stream through the room server without storing the file." : "Choose or drop files before sending.";
    fastButton.disabled = isPeerSending || !hasPendingFiles;
    fastButton.addEventListener("click", () => sendQueueFastToPeer(peerId));

    actions.append(p2pButton, fastButton);
    item.append(name, meta, actions);
    peerList.appendChild(item);
  });
}

function renderReceivedFiles() {
  receivedStateLabel.textContent = receivedTransfers.length === 1 ? "1 file" : `${receivedTransfers.length} files`;
  receivedList.innerHTML = "";

  if (receivedTransfers.length === 0 && activeIncomingTransfers.size === 0) {
    receivedList.appendChild(emptyItem("No files received"));
    return;
  }

  activeIncomingTransfers.forEach((transfer) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    const meta = document.createElement("span");
    const progress = progressBar(transfer.received, transfer.size);

    name.className = "file-name";
    meta.className = "file-meta";
    name.textContent = transfer.name;
    meta.textContent = `${formatBytes(transfer.received)} of ${formatBytes(transfer.size)} / ${formatSpeed(transfer.received, transfer.startedAt)} from ${transfer.from}`;

    item.append(name, meta, progress);
    receivedList.appendChild(item);
  });

  receivedTransfers.forEach((transfer) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    const meta = document.createElement("span");
    const link = document.createElement("a");

    name.className = "file-name";
    meta.className = "file-meta";
    link.className = "download-link";
    name.textContent = transfer.name;
    meta.textContent = `${formatBytes(transfer.size)} from ${transfer.from}`;
    link.href = transfer.url;
    link.download = transfer.name;
    link.textContent = "Download";

    item.append(name, meta, link);
    receivedList.appendChild(item);
  });
}

async function sendQueueToPeer(peerId) {
  const pendingFiles = queuedFiles.filter((file) => !file.completed);

  if (pendingFiles.length === 0 || activePeerSends.has(peerId)) {
    return;
  }

  activePeerSends.add(peerId);
  renderPeers();

  try {
    const channel = await openDataChannel(peerId);

    for (const queuedFile of pendingFiles) {
      queuedFile.status = "Sending";
      queuedFile.sentBytes = 0;
      queuedFile.startedAt = performance.now();
      queuedFile.completed = false;
      renderQueuedFiles();
      await sendFile(channel, queuedFile);
      queuedFile.status = `Sent at ${formatSpeed(queuedFile.size, queuedFile.startedAt)}`;
      queuedFile.sentBytes = queuedFile.size;
      queuedFile.completed = true;
      renderQueuedFiles();
      renderPeers();
    }
  } catch (error) {
    pendingFiles.forEach((file) => {
      if (file.status === "Sending") {
        file.status = "Failed";
        file.completed = false;
      }
    });
    renderQueuedFiles();
    console.error(error);
  } finally {
    activePeerSends.delete(peerId);
    renderPeers();
  }
}

async function sendQueueFastToPeer(peerId) {
  const pendingFiles = queuedFiles.filter((file) => !file.completed);

  if (pendingFiles.length === 0 || socket?.readyState !== WebSocket.OPEN || activePeerSends.has(peerId)) {
    return;
  }

  activePeerSends.add(peerId);
  renderPeers();

  try {
    for (const queuedFile of pendingFiles) {
      queuedFile.status = "Fast sending";
      queuedFile.sentBytes = 0;
      queuedFile.startedAt = performance.now();
      queuedFile.completed = false;
      renderQueuedFiles();
      await sendFileViaRelay(peerId, queuedFile);
      queuedFile.status = `Fast sent at ${formatSpeed(queuedFile.size, queuedFile.startedAt)}`;
      queuedFile.sentBytes = queuedFile.size;
      queuedFile.completed = true;
      renderQueuedFiles();
      renderPeers();
    }
  } catch (error) {
    pendingFiles.forEach((file) => {
      if (file.status === "Fast sending") {
        file.status = "Failed";
        file.completed = false;
      }
    });
    renderQueuedFiles();
    console.error(error);
  } finally {
    activePeerSends.delete(peerId);
    renderPeers();
  }
}

function peerTransferLabel(peerId) {
  const channel = dataChannels.get(peerId);
  const diagnostic = peerDiagnostics.get(peerId);
  const suffix = diagnostic ? ` / ${diagnostic}` : "";

  if (!channel) {
    return `Ready${suffix}`;
  }

  if (channel.readyState === "open") {
    return `Connected${suffix}`;
  }

  return `Preparing${suffix}`;
}

async function openDataChannel(peerId) {
  const existingChannel = dataChannels.get(peerId);

  if (existingChannel?.readyState === "open") {
    return existingChannel;
  }

  const connection = getPeerConnection(peerId);
  const channel = connection.createDataChannel("files", {
    ordered: true
  });

  setupDataChannel(peerId, channel);

  const offer = await connection.createOffer();
  await connection.setLocalDescription(offer);
  sendSignal({
    type: "webrtc-offer",
    to: peerId,
    sdp: connection.localDescription
  });

  await waitForDataChannelOpen(channel);
  updatePeerDiagnostics(peerId);

  return channel;
}

function getPeerConnection(peerId) {
  const existingConnection = peerConnections.get(peerId);

  if (existingConnection) {
    return existingConnection;
  }

  const connection = new RTCPeerConnection({
    iceServers: clientConfig.ice_servers || []
  });

  connection.addEventListener("icecandidate", (event) => {
    if (event.candidate) {
      sendSignal({
        type: "webrtc-ice",
        to: peerId,
        candidate: event.candidate
      });
    }
  });

  connection.addEventListener("datachannel", (event) => {
    setupDataChannel(peerId, event.channel);
  });

  connection.addEventListener("connectionstatechange", () => {
    if (connection.connectionState === "connected") {
      updatePeerDiagnostics(peerId);
    }

    if (["failed", "closed", "disconnected"].includes(connection.connectionState)) {
      dataChannels.delete(peerId);
      peerConnections.delete(peerId);
      peerDiagnostics.delete(peerId);
      renderPeers();
    }
  });

  peerConnections.set(peerId, connection);
  return connection;
}

function setupDataChannel(peerId, channel) {
  if (configuredChannels.has(channel)) {
    return;
  }

  configuredChannels.add(channel);
  dataChannels.set(peerId, channel);
  channel.binaryType = "arraybuffer";
  channel.bufferedAmountLowThreshold = maxBufferedAmount / 2;

  channel.addEventListener("open", () => {
    updatePeerDiagnostics(peerId);
    renderPeers();
  });
  channel.addEventListener("close", () => {
    dataChannels.delete(peerId);
    renderPeers();
  });
  channel.addEventListener("message", (event) => {
    handleDataChannelMessage(peerId, event.data);
  });

  renderPeers();
}

function waitForDataChannelOpen(channel) {
  if (channel.readyState === "open") {
    return Promise.resolve(channel);
  }

  return new Promise((resolve, reject) => {
    const handleOpen = () => {
      cleanup();
      resolve(channel);
    };
    const handleClose = () => {
      cleanup();
      reject(new Error("Data channel closed before opening."));
    };
    const cleanup = () => {
      channel.removeEventListener("open", handleOpen);
      channel.removeEventListener("close", handleClose);
    };

    channel.addEventListener("open", handleOpen);
    channel.addEventListener("close", handleClose);
  });
}

async function handleWebRtcOffer(message) {
  const connection = getPeerConnection(message.from);

  await connection.setRemoteDescription(message.sdp);
  const answer = await connection.createAnswer();
  await connection.setLocalDescription(answer);

  sendSignal({
    type: "webrtc-answer",
    to: message.from,
    sdp: connection.localDescription
  });
}

async function handleWebRtcAnswer(message) {
  const connection = peerConnections.get(message.from);

  if (connection) {
    await connection.setRemoteDescription(message.sdp);
  }
}

async function handleWebRtcIce(message) {
  const connection = getPeerConnection(message.from);

  if (message.candidate) {
    await connection.addIceCandidate(message.candidate);
  }
}

function sendSignal(message) {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

async function sendFile(channel, queuedFile) {
  const transferId = createId();
  const file = queuedFile.file;

  channel.send(JSON.stringify({
    kind: "file-start",
    transfer_id: transferId,
    name: file.name,
    size: file.size,
    type: file.type || "application/octet-stream",
    last_modified: file.lastModified
  }));

  let offset = 0;

  while (offset < file.size) {
    await waitForBuffer(channel);
    const chunk = await file.slice(offset, offset + chunkSize).arrayBuffer();
    channel.send(chunk);
    offset += chunk.byteLength;
    queuedFile.sentBytes = offset;
    queuedFile.status = `${Math.round((offset / file.size) * 100)}% / ${formatSpeed(offset, queuedFile.startedAt)}`;
    scheduleQueuedFilesRender();
  }

  channel.send(JSON.stringify({
    kind: "file-end",
    transfer_id: transferId
  }));
}

async function sendFileViaRelay(peerId, queuedFile) {
  const transferId = createId();
  const file = queuedFile.file;

  sendSignal({
    type: "relay-file-start",
    to: peerId,
    transfer_id: transferId,
    name: file.name,
    size: file.size,
    file_type: file.type || "application/octet-stream",
    last_modified: file.lastModified,
    chunk_size: relayChunkSize
  });

  let offset = 0;
  let index = 0;

  while (offset < file.size) {
    await waitForSocketBuffer();
    const chunk = await file.slice(offset, offset + relayChunkSize).arrayBuffer();
    socket.send(buildRelayFrame({
      type: "relay-chunk",
      to: peerId,
      transfer_id: transferId,
      index
    }, chunk));

    offset += chunk.byteLength;
    index += 1;
    queuedFile.sentBytes = offset;
    queuedFile.status = `${Math.round((offset / file.size) * 100)}% / ${formatSpeed(offset, queuedFile.startedAt)}`;
    scheduleQueuedFilesRender();
  }

  sendSignal({
    type: "relay-file-end",
    to: peerId,
    transfer_id: transferId
  });
}

function waitForBuffer(channel) {
  if (channel.bufferedAmount < maxBufferedAmount) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const handleLow = () => {
      channel.removeEventListener("bufferedamountlow", handleLow);
      resolve();
    };

    channel.addEventListener("bufferedamountlow", handleLow);
  });
}

function waitForSocketBuffer() {
  if (socket?.readyState !== WebSocket.OPEN) {
    return Promise.reject(new Error("Room socket is not connected."));
  }

  if (socket.bufferedAmount < maxSocketBufferedAmount) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const timer = window.setInterval(() => {
      if (socket?.readyState !== WebSocket.OPEN) {
        window.clearInterval(timer);
        reject(new Error("Room socket closed during transfer."));
        return;
      }

      if (socket.bufferedAmount < maxSocketBufferedAmount / 2) {
        window.clearInterval(timer);
        resolve();
      }
    }, 20);
  });
}

function buildRelayFrame(header, payload) {
  const encodedHeader = textEncoder.encode(JSON.stringify(header));
  const encodedPayload = new Uint8Array(payload);
  const frame = new Uint8Array(4 + encodedHeader.byteLength + encodedPayload.byteLength);
  const view = new DataView(frame.buffer);

  view.setUint32(0, encodedHeader.byteLength);
  frame.set(encodedHeader, 4);
  frame.set(encodedPayload, 4 + encodedHeader.byteLength);

  return frame.buffer;
}

function handleDataChannelMessage(peerId, data) {
  if (typeof data === "string") {
    handleTransferControlMessage(peerId, JSON.parse(data));
    return;
  }

  const transfer = activeIncomingTransfers.get(peerId);

  if (!transfer) {
    return;
  }

  transfer.chunks.push(data);
  transfer.received += data.byteLength;
  scheduleReceivedFilesRender();
}

function handleTransferControlMessage(peerId, message) {
  if (message.kind === "file-start") {
    activeIncomingTransfers.set(peerId, {
      transferId: message.transfer_id,
      from: peerId,
      name: message.name,
      size: message.size,
      type: message.type,
      received: 0,
      startedAt: performance.now(),
      chunks: []
    });
    renderReceivedFiles();
    return;
  }

  if (message.kind === "file-end") {
    const transfer = activeIncomingTransfers.get(peerId);

    if (!transfer) {
      return;
    }

    const blob = new Blob(transfer.chunks, {
      type: transfer.type
    });
    const url = URL.createObjectURL(blob);

    activeIncomingTransfers.delete(peerId);
    receivedTransfers.unshift({
      from: transfer.from,
      name: transfer.name,
      size: transfer.size,
      url
    });
    renderReceivedFiles();
  }
}

function handleRelayControlMessage(message) {
  if (message.type === "relay-file-start") {
    activeIncomingTransfers.set(relayTransferKey(message.from, message.transfer_id), {
      transferId: message.transfer_id,
      transport: "Fast relay",
      from: message.from,
      name: message.name,
      size: message.size,
      type: message.file_type,
      received: 0,
      startedAt: performance.now(),
      chunks: []
    });
    renderReceivedFiles();
    return;
  }

  if (message.type === "relay-file-end") {
    const transferKey = relayTransferKey(message.from, message.transfer_id);
    const transfer = activeIncomingTransfers.get(transferKey);

    if (!transfer) {
      return;
    }

    const blob = new Blob(transfer.chunks, {
      type: transfer.type
    });
    const url = URL.createObjectURL(blob);

    activeIncomingTransfers.delete(transferKey);
    receivedTransfers.unshift({
      from: transfer.from,
      name: transfer.name,
      size: transfer.size,
      url
    });
    renderReceivedFiles();
  }
}

async function handleRelayBinaryMessage(data) {
  const frame = data instanceof Blob ? await data.arrayBuffer() : data;

  if (frame.byteLength < 4) {
    return;
  }

  const view = new DataView(frame);
  const headerLength = view.getUint32(0);
  const payloadStart = 4 + headerLength;

  if (headerLength <= 0 || payloadStart > frame.byteLength) {
    return;
  }

  const headerBytes = new Uint8Array(frame, 4, headerLength);
  const header = JSON.parse(textDecoder.decode(headerBytes));
  const transfer = activeIncomingTransfers.get(relayTransferKey(header.from, header.transfer_id));

  if (!transfer) {
    return;
  }

  const payload = frame.slice(payloadStart);
  transfer.chunks.push(payload);
  transfer.received += payload.byteLength;
  scheduleReceivedFilesRender();
}

function relayTransferKey(peerId, transferId) {
  return `relay:${peerId}:${transferId}`;
}

async function updatePeerDiagnostics(peerId) {
  const connection = peerConnections.get(peerId);

  if (!connection) {
    return;
  }

  try {
    const stats = await connection.getStats();
    let selectedPair;

    stats.forEach((report) => {
      if (report.type === "candidate-pair" && (report.selected || report.state === "succeeded" && report.nominated)) {
        selectedPair = report;
      }
    });

    if (!selectedPair) {
      return;
    }

    const localCandidate = stats.get(selectedPair.localCandidateId);
    const remoteCandidate = stats.get(selectedPair.remoteCandidateId);
    const localType = localCandidate?.candidateType || "unknown";
    const remoteType = remoteCandidate?.candidateType || "unknown";
    const rtt = selectedPair.currentRoundTripTime
      ? `${Math.round(selectedPair.currentRoundTripTime * 1000)}ms`
      : null;

    const diagnostic = rtt ? `${localType}-${remoteType}, ${rtt}` : `${localType}-${remoteType}`;

    if (peerDiagnostics.get(peerId) !== diagnostic) {
      peerDiagnostics.set(peerId, diagnostic);
      renderPeers();
    }
  } catch {
    // Diagnostics should never interrupt transfers.
  }
}

function scheduleQueuedFilesRender() {
  if (queuedRenderTimer) {
    return;
  }

  queuedRenderTimer = window.setTimeout(() => {
    queuedRenderTimer = null;
    renderQueuedFiles();
  }, progressRenderIntervalMs);
}

function scheduleReceivedFilesRender() {
  if (receivedRenderTimer) {
    return;
  }

  receivedRenderTimer = window.setTimeout(() => {
    receivedRenderTimer = null;
    renderReceivedFiles();
  }, progressRenderIntervalMs);
}

function emptyItem(label) {
  const item = document.createElement("li");
  item.className = "empty-state";
  item.textContent = label;
  return item;
}

function loadingItem(label) {
  const item = document.createElement("li");
  const spinner = document.createElement("span");
  const text = document.createElement("span");

  item.className = "loading-state";
  spinner.className = "loading-spinner";
  text.textContent = label;
  item.append(spinner, text);
  return item;
}

function progressBar(value, total) {
  const progress = document.createElement("span");
  const fill = document.createElement("span");

  progress.className = "progress-track";
  fill.className = "progress-fill";
  fill.style.width = `${progressPercentage(value, total)}%`;
  progress.appendChild(fill);
  return progress;
}

function progressPercentage(value, total) {
  return total > 0 ? Math.min((value / total) * 100, 100) : 0;
}

function setsMatch(left, right) {
  if (left.size !== right.size) {
    return false;
  }

  for (const value of left) {
    if (!right.has(value)) {
      return false;
    }
  }

  return true;
}

function setTextIfChanged(element, value) {
  if (element.textContent !== value) {
    element.textContent = value;
  }
}

function formatBytes(bytes) {
  if (bytes === 0) {
    return "0 B";
  }

  const units = ["B", "KB", "MB", "GB", "TB"];
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** unitIndex;
  return `${value.toFixed(value >= 10 || unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function formatSpeed(bytes, startedAt) {
  if (!startedAt) {
    return "0 B/s";
  }

  const elapsedSeconds = Math.max((performance.now() - startedAt) / 1000, 0.001);
  return `${formatBytes(bytes / elapsedSeconds)}/s`;
}

function createId() {
  if (crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function getStoredDeviceId() {
  const key = "lokalshare.deviceId";
  const existingId = window.localStorage.getItem(key);

  if (existingId) {
    return existingId;
  }

  const deviceId = createId();
  window.localStorage.setItem(key, deviceId);
  return deviceId;
}

function getStoredDeviceName() {
  const key = "lokalshare.deviceName";
  const existingName = window.localStorage.getItem(key);

  if (existingName) {
    return existingName;
  }

  const platform = navigator.platform || "Browser";
  const suffix = discoveryDeviceId.slice(0, 4).toUpperCase();
  const deviceName = `${platform} ${suffix}`;
  window.localStorage.setItem(key, deviceName);
  return deviceName;
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
