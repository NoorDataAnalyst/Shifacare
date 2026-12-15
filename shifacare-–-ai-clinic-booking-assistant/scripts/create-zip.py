import os
import zipfile

ZIP_NAME = "ShifaCare_AI_Clinic_Booking_Assistant.zip"

EXCLUDE_DIRS = {
    "node_modules",
    "dist",
    "dist-ssr",
    ".git",
    ".data",
    ".vercel",
    "__pycache__",
}

EXCLUDE_FILES = {
    ".env",
    ".env.local",
    ZIP_NAME,
}

EXCLUDE_SUFFIXES = (
    ".db",
    ".db-shm",
    ".db-wal",
    ".log",
)

def create_project_zip():
    root_dir = os.getcwd()
    zip_path = os.path.join(root_dir, ZIP_NAME)
    if os.path.exists(zip_path):
        os.remove(zip_path)

    included_files = []
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for dirpath, dirnames, filenames in os.walk(root_dir):
            dirnames[:] = sorted(
                d for d in dirnames
                if d not in EXCLUDE_DIRS and not d.startswith(".aistudio")
            )
            for filename in sorted(filenames):
                if filename in EXCLUDE_FILES or filename.endswith(EXCLUDE_SUFFIXES):
                    continue
                if filename.startswith(".env.") and filename != ".env.example":
                    continue
                full_path = os.path.join(dirpath, filename)
                rel_path = os.path.relpath(full_path, root_dir)
                zf.write(full_path, rel_path)
                included_files.append(rel_path)

    print(f"Created {ZIP_NAME} with {len(included_files)} files.")
    for f in included_files:
        print(f"  - {f}")

if __name__ == "__main__":
    create_project_zip()
