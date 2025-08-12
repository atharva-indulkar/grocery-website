// server.js - Corrected with proper promise-based connection, transaction handling, and JSON error responses

const express = require('express');
// Use the promise-based version of the library
const mysql = require('mysql2/promise');
const cors = require('cors');

const app = express();
const port = 3000;

app.use(cors());
app.use(express.json());

// Main function to connect to the database and start the server
async function startServer() {
    try {
        // Create a promise-based connection pool
        const db = mysql.createPool({
            host: 'localhost',
            user: 'root',
            password: '',
            database: 'grocery_store',
            waitForConnections: true,
            connectionLimit: 10,
            queueLimit: 0
        });

        console.log('Connected to MySQL database!');

        // --- API Routes ---
        // GET all products
        app.get('/api/products', async (req, res) => {
            try {
                const [results] = await db.query('SELECT * FROM Products');
                res.json(results);
            } catch (err) {
                console.error('Error fetching products:', err);
                res.status(500).json({ message: 'Error fetching products' });
            }
        });

        // POST a new order
        app.post('/api/orders', async (req, res) => {
            const cart = req.body;
            if (!cart || cart.length === 0) {
                return res.status(400).json({ message: 'Cart cannot be empty.' });
            }

            let connection;

            try {
                // Get a connection from the pool
                connection = await db.getConnection();
                await connection.beginTransaction();

                let totalAmount = 0;
                // Store product details to avoid redundant queries
                const productDetails = {};

                // 1. Check stock and retrieve product details with a lock
                for (const item of cart) {
                    const [rows] = await connection.query('SELECT price, stock FROM Products WHERE product_id = ? FOR UPDATE', [item.product_id]);
                    if (rows.length === 0 || rows[0].stock < item.quantity) {
                        await connection.rollback();
                        return res.status(400).json({ message: `Insufficient stock for product ID ${item.product_id}` });
                    }
                    // Store the price for later use
                    productDetails[item.product_id] = rows[0].price;
                    totalAmount += rows[0].price * item.quantity;
                }

                // 2. Create the order
                const [orderResult] = await connection.query('INSERT INTO Orders (total_amount) VALUES (?)', [totalAmount]);
                const orderId = orderResult.insertId;

                // 3. Insert order items and update product stock
                for (const item of cart) {
                    const itemPrice = productDetails[item.product_id]; // Get price from the stored details
                    await connection.query('INSERT INTO OrderItems (order_id, product_id, quantity, price) VALUES (?, ?, ?, ?)', [orderId, item.product_id, item.quantity, itemPrice]);
                    await connection.query('UPDATE Products SET stock = stock - ? WHERE product_id = ?', [item.quantity, item.product_id]);
                }

                await connection.commit();
                res.status(201).json({ message: 'Order placed successfully!', orderId });

            } catch (error) {
                if (connection) {
                    await connection.rollback();
                }
                console.error('Transaction error:', error);
                res.status(500).json({ message: 'An error occurred during order processing.' });
            } finally {
                if (connection) {
                    connection.release();
                }
            }
        });

        // Start the server only after the database connection is successful
        app.listen(port, () => {
            console.log(`Server running at http://localhost:${port}`);
        });

    } catch (err) {
        console.error('Failed to connect to the database:', err.stack);
        // Exit the process if the database connection fails
        process.exit(1);
    }
}

// Call the function to start the server
startServer();