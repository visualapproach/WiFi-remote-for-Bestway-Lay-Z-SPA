// The browser downloads the firmware from GitHub and passes it on to the ESP,
// because the ESP8266 doesn't have enough memory for GitHub's encrypted traffic.
const FW_BASE_URL = "https://raw.githubusercontent.com/visualapproach/WiFi-remote-for-Bestway-Lay-Z-SPA/"
let fwInfo = null

function fwStatus(key, text, extra = "") {
    document.getElementById("fwStatus").textContent = getTranslation(key, text) + extra
}

function fwUrl(file) {
    return FW_BASE_URL + document.getElementById("fwBranch").value + "/firmware/" + file
}

async function getInstalledVersion() {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), 3000)
    try {
        const response = await fetch("/update/", { cache: "no-store", signal: abort.signal })
        if (!response.ok) throw new Error("HTTP " + response.status)
        return await response.text()
    } finally {
        clearTimeout(timer)
    }
}

async function checkFirmware() {
    const button = document.getElementById("fwButton")
    const branch = document.getElementById("fwBranch").value
    button.disabled = true
    fwInfo = null
    document.getElementById("fwAvailable").textContent = "-"
    fwStatus("fwupdate_checking", "Checking...")
    try {
        const installed = await getInstalledVersion()
        document.getElementById("fwInstalled").textContent = installed
        const response = await fetch(fwUrl("version.json"), { cache: "no-store" })
        // the user has selected another branch in the meantime
        if (branch != document.getElementById("fwBranch").value) return
        if (response.status == 404) {
            fwStatus("fwupdate_none", "No firmware is published on this branch.")
            return
        }
        if (!response.ok) throw new Error("HTTP " + response.status)
        fwInfo = await response.json()
        document.getElementById("fwAvailable").textContent = fwInfo.version
        // versions are dates (YYYY-MM-DD-HHMM), so they can be compared as text
        if (fwInfo.version > installed) fwStatus("fwupdate_newer", "A newer version is available.")
        else if (fwInfo.version == installed) fwStatus("fwupdate_uptodate", "You have the latest version.")
        else fwStatus("fwupdate_older", "The installed version is newer than the published one.")
        button.disabled = false
    } catch (error) {
        fwStatus("fwupdate_failed", "Failed:", " " + error.message)
    }
}

function sendFirmware(data, info, password) {
    return new Promise((resolve, reject) => {
        const form = new FormData()
        form.append("firmware", new Blob([data]), "firmware.bin")
        // XMLHttpRequest because fetch can't report upload progress
        const req = new XMLHttpRequest()
        req.open("POST", "/update/?size=" + info.size + "&md5=" + info.md5)
        req.setRequestHeader("Authorization", "Basic " + btoa("admin:" + password))
        req.upload.onprogress = event => {
            fwStatus("fwupdate_sending", "Installing...", " " + Math.round(event.loaded / event.total * 100) + "%")
        }
        req.onload = () => req.status == 200 ? resolve() : reject(new Error(req.responseText || "HTTP " + req.status))
        req.onerror = () => reject(new Error("connection lost"))
        req.send(form)
    })
}

async function waitForVersion(version) {
    for (let i = 0; i < 30; i++) {
        await new Promise(resolve => setTimeout(resolve, 2000))
        try {
            const installed = await getInstalledVersion()
            document.getElementById("fwInstalled").textContent = installed
            return installed == version
        } catch (error) {
            // still restarting
        }
    }
    return false
}

async function updateFirmware(event) {
    event.preventDefault()
    if (!fwInfo) return
    const info = fwInfo
    const controls = ["fwButton", "fwBranch", "fwPassword"].map(id => document.getElementById(id))
    controls.forEach(control => control.disabled = true)
    try {
        fwStatus("fwupdate_downloading", "Downloading...")
        const response = await fetch(fwUrl("firmware.bin"), { cache: "no-store" })
        if (!response.ok) throw new Error("HTTP " + response.status)
        const data = await response.arrayBuffer()
        if (data.byteLength != info.size) throw new Error("wrong file size, try again in a few minutes")
        await sendFirmware(data, info, document.getElementById("fwPassword").value)
        fwStatus("fwupdate_restarting", "Restarting...")
        if (await waitForVersion(info.version)) fwStatus("fwupdate_done", "The update is done.")
        else fwStatus("fwupdate_timeout", "The new version didn't start. Reload this page to check the installed version.")
    } catch (error) {
        fwStatus("fwupdate_failed", "Failed:", " " + error.message)
    }
    controls.forEach(control => control.disabled = false)
}

checkFirmware()
