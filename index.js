import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';

import products from './data/products.json' with { type: 'json' };

const app = express();
const port = process.env.PORT || 3000;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(cors({
    origin: 'http://localhost:5175'
}));

app.use(express.json());

app.use(express.static(path.join(__dirname, 'public')));

// GET products
app.get('/products', (req, res) => {
    res.json(products);
});

// GET product by ID
app.get('/products/:id', (req, res) => {
    const product = products.find(
        p => p.id === Number(req.params.id)
    );

    if (!product) {
        return res.status(404).json({
            message: 'Product not found'
        });
    }

    res.json(product);
});

app.listen(port, () => {
    console.log(`Server running at http://localhost:${port}`);
});