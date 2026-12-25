

function topNav() {
    const x = document.getElementById("topnav")
    if (x.className === "topnav") {
        x.className += " responsive"
    } else {
        x.className = "topnav"
    }
}

function togglePlainText(id) {
    const x = document.getElementById(id)
    if (x.type === "password") {
        x.type = "text"
    } else {
        x.type = "password"
    }
}

function validatePassword(id) {
    const x = document.getElementById(id)
    if (x.value == "<enter password>") {
        alert("Please enter a password to continue.")
        return false
    }
    return true
}

// Function to update the displayed number
function updateNumber(input) {
    // not every selector has a separate display (e.g. brightness shows the input itself)
    const numDisplay = input.parentElement.querySelector(".numDisplay")
    if (numDisplay) numDisplay.textContent = input.value
}

function increaseNumber(id) {
    const x = document.getElementById(id)
    let val = Number(x.value)
    if (Number(x.max) > val) x.value = val + 1
    updateNumber(x)
}

function decreaseNumber(id) {
    const x = document.getElementById(id)
    let val = Number(x.value)
    if (Number(x.min) < val) x.value = val - 1
    updateNumber(x)
}

function buttonConfirm(elem, text = "", timeout = 3, reset = true) {
    const originalText = elem.innerHTML

    elem.innerHTML = text == "" ? "&check;" : text
    elem.disabled = true

    if (reset) {
        setTimeout(function () {
            elem.innerHTML = originalText
            elem.disabled = false
        }, timeout * 1000)
    }
}
