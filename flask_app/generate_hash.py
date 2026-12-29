"""
generate_hash.py – CafeQ helper script
Prints a Werkzeug password hash you can paste into your .env file.

Usage:
    python generate_hash.py

It will prompt you for the password interactively (input is hidden).
Never run this script in a CI environment or pipe a password via stdin.
"""

import getpass
from werkzeug.security import generate_password_hash

def main():
    print("CafeQ – Admin Password Hash Generator")
    print("=" * 40)
    password = getpass.getpass("Enter admin password: ")
    if not password:
        print("Error: password cannot be empty.")
        return
    confirm = getpass.getpass("Confirm password: ")
    if password != confirm:
        print("Error: passwords do not match.")
        return

    hashed = generate_password_hash(password, method="pbkdf2:sha256", salt_length=16)
    print()
    print("Add this line to your .env file:")
    print("-" * 40)
    print(f"ADMIN_PASSWORD_HASH={hashed}")
    print("-" * 40)
    print("Done. Keep this hash private — delete this terminal session if needed.")

if __name__ == "__main__":
    main()
