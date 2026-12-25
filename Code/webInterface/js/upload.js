// Files chosen by the user: { file, state, message }, state = waiting | uploading | done | failed
let uploadList = []
let uploading = false

const uploadIcons = { waiting: "", uploading: "\u2026", done: "\u2713", failed: "\u2717" }

function formatSize(bytes) {
    return bytes < 1024 ? bytes + " B" : (bytes / 1024).toFixed(1) + " kB"
}

function renderUploadList() {
    const table = document.getElementById("uploadList")
    table.textContent = ""
    uploadList.forEach(item => {
        const row = table.insertRow()
        const nameCell = row.insertCell()
        nameCell.textContent = item.file.name
        nameCell.style.wordBreak = "break-all"
        row.insertCell().textContent = formatSize(item.file.size)
        row.insertCell().textContent = (uploadIcons[item.state] + " " + item.message).trim()

        const removeButton = document.createElement("button")
        removeButton.type = "button"
        removeButton.className = "button_red"
        removeButton.style.minWidth = "0"
        removeButton.textContent = "\u00D7"
        removeButton.setAttribute("aria-label", "Remove " + item.file.name)
        removeButton.disabled = uploading
        removeButton.onclick = () => {
            uploadList = uploadList.filter(other => other !== item)
            renderUploadList()
        }
        const removeCell = row.insertCell()
        removeCell.style.textAlign = "right"
        removeCell.appendChild(removeButton)
    })
    document.getElementById("uploadEmpty").hidden = uploadList.length > 0
    document.getElementById("browse_for_file").disabled = uploading
    document.getElementById("uploadButton").disabled = uploading || !uploadList.some(item => item.state != "done")
}

function addFiles(input) {
    Array.from(input.files).forEach(file => {
        // a file with the same name would overwrite the previous one on the ESP, so keep only the latest
        uploadList = uploadList.filter(item => item.file.name !== file.name)
        uploadList.push({ file: file, state: "waiting", message: "" })
    })
    // makes it possible to select the same file again
    input.value = ""
    renderUploadList()
}

async function uploadFile(item) {
    item.state = "uploading"
    item.message = ""
    renderUploadList()
    try {
        const data = new FormData()
        data.append("file", item.file, item.file.name)
        // the ESP redirects to success.html when the file is saved. No need to load that page for every file.
        const response = await fetch("/upload.html", { method: "POST", body: data, redirect: "manual" })
        if (response.type !== "opaqueredirect" && !response.ok) throw new Error(await response.text())
        item.state = "done"
    } catch (error) {
        item.state = "failed"
        item.message = error.message
    }
}

// Send one file at a time, the ESP can't handle parallel uploads
async function uploadFiles(event) {
    event.preventDefault()
    if (uploading) return
    uploading = true
    for (const item of uploadList) {
        if (item.state != "done") await uploadFile(item)
    }
    uploading = false
    renderUploadList()
}

renderUploadList()
