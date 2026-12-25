import React, { useState } from 'react';
import Button from 'react-bootstrap/Button';


function CustomModal(props) {
    const [show, setShow] = useState(false);
  
    const handleClose = () => setShow(false);
    const handleShow = () => setShow(true);

    return(
        <div>
            <button onClick={handleShow} className="about-button">{props.buttonText}</button>
            {show ? (
            <div className="Modal">
                <aside className="Modal__content" role="dialog" aria-modal="true" aria-labelledby="modal-title">
                    <div className="Modal__content--header">
                        <h2 id="modal-title">{props.title}</h2>
                        <p>{props.subtitle}</p>
                    </div>
                    <div>
                        {props.content}
                    </div>
                    <div className="Modal__content--footer">
                        <Button onClick={handleClose} autoFocus>
                        Close
                        </Button>
                    </div>
                </aside>
            </div>
            ) : (
                null
            )}
        </div>  
    )
}

export default CustomModal;