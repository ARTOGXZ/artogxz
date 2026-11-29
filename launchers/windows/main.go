// Aeva launcher for Windows: "Aeva (Windows).exe" at the top of the drive.
// It starts the app from the drive's "Aeva System" folder without opening a
// console window, and shows a message box if something is missing.
//
// Build (from the repository root): bash scripts/build-windows-launcher.sh
package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

const title = "Aeva"

func messageBox(text string) {
	user32 := syscall.NewLazyDLL("user32.dll")
	proc := user32.NewProc("MessageBoxW")
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString(title)
	const mbIconWarning = 0x30
	proc.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), mbIconWarning)
}

func exists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// The folder that holds app, runtime, models and data: "Aeva System" next to
// this program, or the drive itself on drives set up before that folder existed.
func systemDir(root string) string {
	s := filepath.Join(root, "Aeva System")
	if exists(filepath.Join(s, "app")) {
		return s
	}
	return root
}

func main() {
	self, err := os.Executable()
	if err != nil {
		messageBox("Aeva could not find where it is running from.")
		return
	}
	root := filepath.Dir(self)
	sys := systemDir(root)

	key := "win-x64"
	arch := strings.ToUpper(os.Getenv("PROCESSOR_ARCHITEW6432") + os.Getenv("PROCESSOR_ARCHITECTURE"))
	if strings.Contains(arch, "ARM64") && exists(filepath.Join(sys, "runtime", "win-arm64", "electron", "electron.exe")) {
		key = "win-arm64"
	}
	electron := filepath.Join(sys, "runtime", key, "electron", "electron.exe")
	app := filepath.Join(sys, "app")
	if !exists(electron) || !exists(app) {
		messageBox("Aeva for Windows is not on this drive, or the drive is incomplete.\n\n" +
			"Run SETUP-DRIVE-WINDOWS.bat from the Aeva download again to repair the drive.")
		return
	}

	cmd := exec.Command(electron, app)
	cmd.Dir = sys
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := cmd.Start(); err != nil {
		messageBox("Aeva could not start:\n\n" + err.Error())
		return
	}
	_ = cmd.Process.Release()
}
