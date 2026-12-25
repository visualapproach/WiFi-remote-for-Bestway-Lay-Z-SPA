// The browser downloads the update from GitHub and passes it on to the ESP,
// because the ESP8266 doesn't have enough memory for GitHub's encrypted traffic.
const FW_BASE_URL = "https://raw.githubusercontent.com/visualapproach/WiFi-remote-for-Bestway-Lay-Z-SPA/"
// The user's own files are kept here while the file system is replaced, in case the page is closed
const FW_BACKUP_KEY = "fwFileBackup"
// Credentials can't be read from the ESP. They are stored in EEPROM nowadays, so they aren't needed.
const FW_UNREADABLE = ["mqtt.json", "wifi.json"]
let fwInfo = null

const fwElement = id => document.getElementById(id)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function fwStatus(key, text, extra = "") {
    fwElement("fwStatus").textContent = getTranslation(key, text) + extra
}

function fwUrl(file) {
    return FW_BASE_URL + fwElement("fwBranch").value + "/firmware/" + file
}

// Get a file from the ESP. Returns null if it doesn't exist
async function espFetch(path, timeout = 3000) {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), timeout)
    try {
        const response = await fetch(path, { cache: "no-store", signal: abort.signal })
        if (response.status == 404) return null
        if (!response.ok) throw new Error(path + ": HTTP " + response.status)
        return await response.blob()
    } finally {
        clearTimeout(timer)
    }
}

async function espText(path) {
    const blob = await espFetch(path)
    return blob ? (await blob.text()).trim() : null
}

async function showInstalled() {
    const installed = { firmware: await espText("/update/"), filesystem: await espText("/webversion.txt") }
    fwElement("fwInstalled").textContent = installed.firmware
    fwElement("fsInstalled").textContent = installed.filesystem || "?"
    return installed
}

function lockControls(locked) {
    fwElement("fwControls").disabled = locked
}

function updateButton() {
    fwElement("fwButton").disabled = !fwInfo || !(fwElement("fwSelect").checked || fwElement("fsSelect").checked)
}

async function checkFirmware() {
    const branch = fwElement("fwBranch").value
    fwInfo = null
    fwElement("fwAvailable").textContent = fwElement("fsAvailable").textContent = "-"
    fwElement("fwSelect").checked = fwElement("fsSelect").checked = false
    updateButton()
    fwElement("fwRestore").hidden = !localStorage.getItem(FW_BACKUP_KEY)
    fwStatus("fwupdate_checking", "Checking...")
    try {
        const installed = await showInstalled()
        const response = await fetch(fwUrl("version.json"), { cache: "no-store" })
        // the user has selected another branch in the meantime
        if (branch != fwElement("fwBranch").value) return
        if (response.status == 404) {
            fwStatus("fwupdate_none", "No firmware is published on this branch.")
            return
        }
        if (!response.ok) throw new Error("HTTP " + response.status)
        const info = await response.json()
        if (branch != fwElement("fwBranch").value) return
        fwInfo = info
        // "release" (the git tag) is only in version.json files published by newer builds
        fwElement("fwAvailable").textContent = info.release ? info.version + " (" + info.release + ")" : info.version
        fwElement("fsAvailable").textContent = info.filesystem ? info.version : "-"
        fwElement("fsSelect").disabled = !info.filesystem
        // versions are dates (YYYY-MM-DD-HHMM), so they can be compared as text
        const fwNewer = info.version > installed.firmware
        const fsNewer = !!info.filesystem && info.version > (installed.filesystem || "")
        fwElement("fwSelect").checked = fwNewer
        fwElement("fsSelect").checked = fsNewer
        if (fwNewer || fsNewer) fwStatus("fwupdate_newer", "A newer version is available.")
        else if (info.version == installed.firmware) fwStatus("fwupdate_uptodate", "You have the latest version.")
        else fwStatus("fwupdate_older", "The installed version is newer than the published one.")
        updateButton()
    } catch (error) {
        fwStatus("fwupdate_failed", "Failed:", " " + error.message)
    }
}

async function download(file, info) {
    fwStatus("fwupdate_downloading", "Downloading...", " " + file)
    const response = await fetch(fwUrl(file), { cache: "no-store" })
    if (!response.ok) throw new Error(file + ": HTTP " + response.status)
    const data = await response.arrayBuffer()
    if (data.byteLength != info.size) throw new Error("wrong file size, try again in a few minutes")
    return data
}

// type = firmware | filesystem
function sendImage(type, data, info, password) {
    return new Promise((resolve, reject) => {
        const form = new FormData()
        form.append(type, new Blob([data]), type + ".bin")
        // XMLHttpRequest because fetch can't report upload progress
        const req = new XMLHttpRequest()
        req.open("POST", "/update/?type=" + type + "&size=" + info.size + "&md5=" + info.md5)
        req.setRequestHeader("Authorization", "Basic " + btoa("admin:" + password))
        req.upload.onprogress = event => {
            fwStatus("fwupdate_sending", "Installing...", " " + type + " " + Math.round(event.loaded / event.total * 100) + "%")
        }
        req.onload = () => {
            if (req.status == 200) return resolve()
            const error = new Error(req.responseText || "HTTP " + req.status)
            // the ESP has answered that nothing was changed
            error.rejected = true
            reject(error)
        }
        req.onerror = () => reject(new Error("connection lost"))
        req.send(form)
    })
}

// Wait for the ESP to restart. It doesn't answer while it is replacing the file system.
async function waitForRestart() {
    fwStatus("fwupdate_restarting", "Restarting...")
    for (let i = 0; i < 45; i++) {
        await sleep(2000)
        try {
            return await showInstalled()
        } catch (error) {
            // still restarting
        }
    }
    throw new Error("no answer from the module")
}

function toDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result)
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(blob)
    })
}

// Save all files that weren't installed with the web interface, and aren't part of the new one
async function backupFiles(newFiles) {
    fwStatus("fwupdate_backup", "Saving your files...")
    const page = new DOMParser().parseFromString(await espText("/dir/") || "", "text/html")
    const prefix = "/remove/?FileToRemove="
    const names = Array.from(page.querySelectorAll("a"), link => link.getAttribute("href"))
        .filter(href => href && href.startsWith(prefix)).map(href => href.slice(prefix.length))
    if (!names.length) throw new Error("can't list the files")
    const installedFiles = (await espText("/filelist.txt") || "").split(/\s+/)
    const skip = new Set([...installedFiles, ...newFiles, ...FW_UNREADABLE, "filelist.txt"])

    const backup = []
    for (const name of names) {
        // the ESP would send the compressed version if there is one
        if (skip.has(name) || names.includes(name + ".gz")) continue
        fwStatus("fwupdate_backup", "Saving your files...", " " + name)
        const blob = await espFetch("/" + encodeURIComponent(name), 60000)
        if (!blob) throw new Error("can't read " + name)
        backup.push({ name: name, data: await toDataUrl(blob) })
    }
    // Restored last, because the ESP overwrites it when something is switched on or off
    backup.sort((a, b) => (a.name == "states.txt") - (b.name == "states.txt"))
    // Throws an error if there isn't enough space, and then nothing has been changed on the ESP
    localStorage.setItem(FW_BACKUP_KEY, JSON.stringify(backup))
}

async function restoreFiles() {
    const backup = JSON.parse(localStorage.getItem(FW_BACKUP_KEY) || "[]")
    for (const item of backup) {
        fwStatus("fwupdate_restoring", "Restoring your files...", " " + item.name)
        const form = new FormData()
        form.append("file", await (await fetch(item.data)).blob(), item.name)
        const response = await fetch("/upload.html", { method: "POST", body: form, redirect: "manual" })
        if (response.type !== "opaqueredirect" && !response.ok) throw new Error(item.name + ": " + await response.text())
    }
    if (backup.length) {
        // some of the files are only read at startup
        await fetch("/restart/", { redirect: "manual" })
        await sleep(3000)
        await waitForRestart()
    }
    localStorage.removeItem(FW_BACKUP_KEY)
}

async function runLocked(action) {
    lockControls(true)
    try {
        await action()
    } catch (error) {
        fwStatus("fwupdate_failed", "Failed:", " " + error.message)
    }
    fwElement("fwRestore").hidden = !localStorage.getItem(FW_BACKUP_KEY)
    lockControls(false)
}

function restoreBackup() {
    runLocked(async () => {
        await restoreFiles()
        fwStatus("fwupdate_done", "The update is done. Reload the page.")
    })
}

function updateFirmware(event) {
    event.preventDefault()
    if (!fwInfo) return
    const info = fwInfo
    const password = fwElement("fwPassword").value
    const firmware = fwElement("fwSelect").checked
    const filesystem = fwElement("fsSelect").checked
    runLocked(async () => {
        // An old backup must be restored first, it would be overwritten by a new one
        if (filesystem && localStorage.getItem(FW_BACKUP_KEY)) {
            fwStatus("fwupdate_pending", "Restore your files from the previous update first.")
            return
        }
        // Download everything before anything is changed
        const fwData = firmware && await download("firmware.bin", info)
        const fsData = filesystem && await download("littlefs.bin", info.filesystem)

        // The firmware goes first, because the new web interface may need it
        if (firmware) {
            await sendImage("firmware", fwData, info, password)
            if ((await waitForRestart()).firmware != info.version) throw new Error("the new firmware didn't start")
        }
        if (filesystem) {
            await backupFiles(info.filesystem.files)
            try {
                await sendImage("filesystem", fsData, info.filesystem, password)
            } catch (error) {
                if (error.rejected) localStorage.removeItem(FW_BACKUP_KEY)
                throw error
            }
            if ((await waitForRestart()).filesystem != info.version) throw new Error("the new web interface wasn't installed")
            await restoreFiles()
        }
        fwStatus("fwupdate_done", "The update is done. Reload the page.")
    })
}

checkFirmware()
