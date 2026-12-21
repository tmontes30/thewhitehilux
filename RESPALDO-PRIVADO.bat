@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  === Respaldo privado de The White Hilux ===
echo  Sube a tu repo PRIVADO de GitHub: fotos originales, pedidos al proveedor, estrategia,
echo  datos de la tienda (pedidos, clientes, compras) y la memoria de Claude.
echo.
node scripts\respaldo-privado.js
echo.
pause
