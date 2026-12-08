from PIL import Image
from pathlib import Path

# imagesフォルダを指定
folder = Path(__file__).resolve().parent / "images"

# PNG画像をすべて取得
for file in folder.rglob("*"):

    if file.suffix.lower() != ".png":
        continue

    # 拡張子をWebPに変更
    output = file.with_suffix(".webp")

    # すでに変換済みならスキップ
    if output.exists():
        continue

    # 画像をWebPに変換
    with Image.open(file) as img:
        img.save(output, "WEBP", quality=80)

    # 変換前後の容量を表示
    before = file.stat().st_size / 1024
    after = output.stat().st_size / 1024

    print(f"{file.name}: {before:.1f}KB → {after:.1f}KB")

print("すべての画像の変換が完了しました！")